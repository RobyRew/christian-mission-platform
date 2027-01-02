/**
 * The words of the morning (docs/slices/P1-24.md, section 3). What stands on a page that is still closed is said by the
 * season alone: the hour the office shows, and nothing of the person.
 */
import { TSHIRT_SIZES } from '@platform/apply/options';
import { siteDateLocale } from '@platform/content/dates';
import { dayIn } from '@platform/core/season/time';
import { type Locale, plural, type Translate, translate } from '@platform/i18n';
import type { OwnTeam, RosterEntry } from '@platform/season/teams/portal';

import { instantDay, shortDay, startHour } from '../portal/words.ts';
import { languageText } from '../teams/words.ts';
import type { Unit } from './countdown.ts';
import type { OwnDoor } from './load.ts';

/** The team of whoever reads (docs/slices/P1-23.md, section 4). */
export const TEAM_PATH = '/team';

/** Where the press that opens it is posted, and the address the page had, which leads on. */
export const OPENING_POST = '/portal/team';

/** What the address asks for: the morning, once the team is open, and the line of a press that came too early. */
export const SEE = 'see';
export const SUNRISE = 'sunrise';
export const EARLY = 'early';
export const SEASON = 'season';

/** The day after `day`, as a calendar counts. */
function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** When it opens: "You open it tomorrow at 16:00.", by the season's own clock; without an hour, that we will write. */
export function opensText(
  t: Translate,
  locale: Locale,
  door: Pick<OwnDoor, 'opensAt' | 'now' | 'timeZone'>,
): string {
  const { opensAt, now, timeZone } = door;
  if (opensAt === null) return t('reveal.opens.unsaid');
  const iso = opensAt.toISOString();
  const time = startHour(iso, timeZone, locale);
  const today = dayIn(now, timeZone);
  const day = dayIn(opensAt, timeZone);
  if (day !== null && day === today) return t('reveal.opens.today', { time });
  if (day !== null && today !== null && day === dayAfter(today)) {
    return t('reveal.opens.tomorrow', { time });
  }
  return t('reveal.opens.day', { day: instantDay(iso, timeZone, locale), time });
}

/** The forms of each unit, for the script that keeps the number moving. */
export type UnitWords = Readonly<Record<Unit, Readonly<Record<string, string>>>>;

export function unitWords(locale: Locale): UnitWords {
  const forms = (unit: Unit): Record<string, string> => ({
    one: translate(locale, `reveal.left.${unit}.one`),
    few: translate(locale, `reveal.left.${unit}.few`),
    other: translate(locale, `reveal.left.${unit}.other`),
  });
  return { day: forms('day'), hour: forms('hour'), minute: forms('minute') };
}

/** The word beside `count` of `unit`. */
export function unitText(locale: Locale, unit: Unit, count: number): string {
  return translate(locale, plural(locale, `reveal.left.${unit}`, count));
}

/** "from 2 to 13 August": the month once when both days have it. */
export function spanText(
  t: Translate,
  locale: Locale,
  startsOn: string | null,
  endsOn: string | null,
): string | undefined {
  if (startsOn === null || endsOn === null) return undefined;
  const sameMonth = startsOn.slice(0, 7) === endsOn.slice(0, 7);
  const start = sameMonth
    ? new Intl.DateTimeFormat(siteDateLocale(locale), { day: 'numeric', timeZone: 'UTC' }).format(
        new Date(`${startsOn}T00:00:00Z`),
      )
    : shortDay(startsOn, locale);
  return t('reveal.days', { start, end: shortDay(endsOn, locale) });
}

const counted = (
  t: Translate,
  locale: Locale,
  base:
    | 'reveal.children'
    | 'reveal.with.more'
    | 'reveal.with.own'
    | 'reveal.with.people'
    | 'teams.portal.children',
  count: number,
  more: Readonly<Record<string, string>> = {},
): string => t(plural(locale, base, count), { count: String(count), ...more });

/** "About 60 children wait for you there.", when the office said how many. */
export function childrenText(t: Translate, locale: Locale, team: OwnTeam): string | undefined {
  const { expectedChildren } = team;
  return expectedChildren === null || expectedChildren < 1
    ? undefined
    : counted(t, locale, 'reveal.children', expectedChildren);
}

/** "60 children, 6 to 12 years old", of what is known. */
export function villageFacts(t: Translate, locale: Locale, team: OwnTeam): string | undefined {
  const { expectedChildren, ageGroups } = team;
  const parts = [
    expectedChildren === null || expectedChildren < 1
      ? undefined
      : counted(t, locale, 'teams.portal.children', expectedChildren),
    ageGroups.length === 0
      ? undefined
      : t('reveal.ages', {
          from: String(Math.min(...ageGroups.map((group) => group.from))),
          to: String(Math.max(...ageGroups.map((group) => group.to))),
        }),
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(', ');
}

/** The place of a function among the people: whoever leads first. */
const RANKS = ['leader', 'assistant_leader', 'teacher', 'helper', 'other'];

export function peopleOf(team: OwnTeam): RosterEntry[] {
  return [...team.roster].sort(
    (one, other) => RANKS.indexOf(one.function) - RANKS.indexOf(other.function),
  );
}

export function fullName(entry: Pick<RosterEntry, 'givenName' | 'familyName'>): string {
  return `${entry.givenName} ${entry.familyName}`;
}

/** "You go with Iris Example, who leads, and 6 more." Nothing for somebody who is alone in it for now. */
export function companyText(t: Translate, locale: Locale, team: OwnTeam): string | undefined {
  const others = team.roster.filter((entry) => !entry.own);
  // An early leader is told how many go, and who leads with them.
  const count = team.secret ? Math.max(0, (team.numbers?.people ?? 0) - 1) : others.length;
  if (count === 0) return undefined;
  if (team.function === 'leader') return counted(t, locale, 'reveal.with.own', count);
  const leader = others.find((entry) => entry.function === 'leader');
  if (leader === undefined) return counted(t, locale, 'reveal.with.people', count);
  const name = fullName(leader);
  return count === 1
    ? t('reveal.with.leader', { name })
    : counted(t, locale, 'reveal.with.more', count - 1, { name });
}

/** One line of the numbers of a team: what is counted, and how many there are of each. */
export interface Figure {
  name: string;
  of: (readonly [string, number])[];
}

/**
 * The ages, the languages and the T-shirts of a team, for a leader who may not read who has them. The database gives
 * the sizes by the keys of the form and in the order of a dictionary: they are written as on a label, the smallest first.
 */
export function figuresOf(t: Translate, team: OwnTeam): Figure[] {
  const { numbers } = team;
  if (numbers === null) return [];
  return [
    { name: t('reveal.numbers.ages'), of: Object.entries(numbers.ages) },
    {
      name: t('reveal.numbers.languages'),
      of: Object.entries(numbers.languages).map(
        ([key, count]) => [languageText(t, key), count] as const,
      ),
    },
    {
      name: t('reveal.numbers.shirts'),
      of: TSHIRT_SIZES.flatMap((size) => {
        const count = numbers.shirts[size];
        return count === undefined ? [] : [[size.toUpperCase(), count] as const];
      }),
    },
  ].filter((figure) => figure.of.length > 0);
}

/** The size the name of a village is set in, by its longest word, so that no word is broken. */
export function nameSize(name: string): 'm' | 'l' | undefined {
  const longest = Math.max(...name.split(/[\s-]+/).map((word) => Array.from(word).length));
  if (longest > 12) return 'l';
  return longest > 8 ? 'm' : undefined;
}
