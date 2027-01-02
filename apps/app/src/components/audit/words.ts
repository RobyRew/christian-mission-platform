/**
 * The words of the history (docs/slices/P1-22.md, section 3.9 and repair 11): a line as a sentence in the reader's
 * language, who acted, the day over the lines, and what the list is narrowed to.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { RecordActor } from '@platform/db/reports/audit';
import { type Locale, type MessageKey, plural, type Translate, translator } from '@platform/i18n';

import { roleName } from '../roles/words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { isMessageKey } from '../staff/words.ts';
import { NAMES_SHOWN, type What, WITH } from './acts.ts';
import type { Line } from './lines.ts';
import type { Entry } from './load.ts';

/** The contexts without a person that somebody stands behind; every other one is the platform's own work. */
const SYSTEMS: Readonly<Record<string, MessageKey>> = {
  'applicant-code': 'history.who.applicant',
  'guardian-consent': 'history.who.guardian',
  'mail-unsubscribe': 'history.who.visitor',
  'newsletter-confirm': 'history.who.visitor',
  'role-invitation': 'history.who.invited',
};

/** The name a person has once their data is erased (`erasure_carry_out`, packages/db/migrations). */
const ERASED = 'Erased person';

/** A name as the page gives it: one that was erased is said in the reader's language. */
export function nameText(t: Translate, name: string): string {
  return name === ERASED ? t('history.erased') : name;
}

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
  const name = `${actor.givenName} ${actor.familyName}`;
  return name === ERASED ? t('history.erased') : name;
}

/** A sentence in its pieces: the names in it are drawn bolder than the rest. */
export type Sentence = readonly { text: string; name: boolean }[];

/** Characters of nobody's alphabet, put where a name goes. */
const WHO = '\uE000';
const WHOM = '\uE001';

/** A text with the marks of its names, cut at them, and ended as a sentence is. */
function sentenceOf(text: string, names: { who: string; whom: string }): Sentence {
  const pieces = text.split(/([\uE000\uE001])/).map((piece) => ({
    text: piece === WHO ? names.who : piece === WHOM ? names.whom : piece,
    name: piece === WHO || piece === WHOM,
  }));
  return [...pieces, { text: '.', name: false }].filter((piece) => piece.text !== '');
}

function thingText(t: Translate, what: What, form: 'of' | 'own', whom = ''): string | undefined {
  const key = `history.what.${what}.${form}`;
  return isMessageKey(key) ? t(key, { whom }) : undefined;
}

/** Texts in the language's own way of a list. */
function allText(locale: Locale, texts: readonly string[]): string {
  return new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(texts);
}

/** The people of a line, by name. */
function listText(t: Translate, locale: Locale, line: Line): string | undefined {
  const names = line.people.map(({ name }) => nameText(t, name));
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
  // Somebody who was erased has no name a sentence could take: they are said under it.
  const alone =
    line.unnamed === 0 && line.people.length === 1 && line.people[0]?.name !== ERASED
      ? line.people[0]
      : undefined;
  const own = line.own ? thingText(t, line.what, 'own') : undefined;
  const of =
    own === undefined && alone !== undefined ? thingText(t, line.what, 'of', WHOM) : undefined;
  const text = t(`history.did.${line.did}`, {
    who: WHO,
    what: own ?? of ?? t(`history.what.${line.what}`),
  });
  const under = [
    own === undefined && of === undefined ? listText(t, locale, line) : undefined,
    line.role === undefined
      ? undefined
      : roleName(t, line.role.key, new Map([[line.role.key, line.role.name ?? line.role.key]])),
    line.season,
    withText(t, locale, line),
  ];
  return {
    sentence: sentenceOf(text, {
      who: first === undefined ? '' : whoText(t, first),
      whom: alone?.name ?? '',
    }),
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

/** A day as the heading of its lines: today, yesterday with its date, else the weekday and the date, with its year. */
export function dayHeading(locale: Locale, day: string, now: Date): string {
  const t = translator(locale);
  const today = dayOf(now);
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (day === today) return t('finance.day.today');
  const before = day === yesterday.toISOString().slice(0, 10);
  const text = new Intl.DateTimeFormat(siteDateLocale(locale), {
    ...(before ? {} : { weekday: 'long' }),
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  if (before) return `${t('finance.day.yesterday')}, ${text}`;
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

/**
 * A record's filter as it was written, a line for each name. Of a record of one thing whose person it does not tell this
 * reader (`closed`), the identifier that leads to them stays out.
 */
export function recordLines(entry: Entry): string[] {
  const [only, ...more] = entry.told.ids;
  const shut = more.length === 0 && only !== undefined && entry.closed?.includes(only) === true;
  return Object.entries(entry.filter ?? {})
    .map(([name, value]) => ({
      name,
      text: Array.isArray(value) ? value.join(', ') : String(value),
    }))
    .filter(({ text }) => !shut || text !== only)
    .map(({ name, text }) => `${name}: ${text}`);
}

/** A day of the filter, with its year when it is another one. */
function dateText(locale: Locale, day: string, now: Date): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === dayOf(now).slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
}

/** The days a list is narrowed to, as its page says them. */
export function spanText(
  locale: Locale,
  { from, to }: { from?: string | undefined; to?: string | undefined },
  now: Date,
): string | undefined {
  const t = translator(locale);
  const first = from === undefined ? undefined : dateText(locale, from, now);
  const last = to === undefined ? undefined : dateText(locale, to, now);
  if (first === undefined && last === undefined) return undefined;
  if (first === undefined) return t('history.narrow.until', { day: last ?? '' });
  if (last === undefined) return t('history.narrow.since', { day: first });
  return from === to ? first : t('history.narrow.span', { first, last });
}
