/**
 * The season's facts on the home page (docs/slices/P1-06.md, decisions 9 and 10; 05 §5 row 2): the dates
 * by state and the contribution by region. Drawn from the season, never typed into a block (P-176). A fact
 * whose day is missing is left out, never shown as a dash or as "to be announced".
 */
import { siteDateLocale } from '@platform/content/dates';
import { fallbackLang } from '@platform/content/values';
import { seasonValues } from '@platform/core/season/variables';
import { translate, type Locale, type MessageKey } from '@platform/i18n';
import { factsOf, type PublicSeason } from '@platform/season/public';

import type { HomeState } from './compose.ts';

export interface SeasonFact {
  key: 'when' | 'registration_opens' | 'apply_by' | 'contribution';
  label: string;
  value: string;
}

/** A region's contribution as the facts draw it. */
export interface RegionContribution {
  region: string;
  name: string;
  value: string;
  /** The cost's note when it has an amount as well ("Travel to Chișinău not included"). */
  note?: string;
  /** `en` where an English text stands in for the page's language (the element's `lang`). */
  nameLang?: 'en' | undefined;
  valueLang?: 'en' | undefined;
  noteLang?: 'en' | undefined;
}

/** The states whose hero draws the season's facts (decision 4). */
const FACT_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
]);

/** The states whose facts carry the contribution (decision 4: dates only in `in_mission`). */
export const CONTRIBUTION_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'preparation',
]);

const LABELS: Record<SeasonFact['key'], MessageKey> = {
  when: 'home.facts.when',
  registration_opens: 'home.facts.registrationOpens',
  apply_by: 'home.facts.applyBy',
  contribution: 'home.facts.contribution',
};

/** The calendar day `YYYY-MM-DD` as its midnight in UTC, or null when it is not a day. */
function dayOf(day: string | null): Date | null {
  if (day === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const date = Number(match[3]);
  // setUTCFullYear keeps a year below 100 as written, which Date.UTC would move into the 1900s.
  const at = new Date(0);
  at.setUTCFullYear(year, month, date);
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month || at.getUTCDate() !== date) {
    return null;
  }
  return at;
}

/**
 * A calendar day is formatted in UTC from its UTC midnight, so no zone moves it to another day; in the
 * site's date locale, the day before the month in every language (`siteDateLocale`).
 */
function dayFormat(locale: Locale): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(siteDateLocale(locale), { dateStyle: 'long', timeZone: 'UTC' });
}

/**
 * The calendar days from `startsOn` to `endsOn` as one range in `locale` (`formatRange`, which leaves out
 * the month and the year the two days share). Throws a RangeError when either is not a day `YYYY-MM-DD`.
 */
export function dayRange(startsOn: string, endsOn: string, locale: Locale): string {
  const start = dayOf(startsOn);
  const end = dayOf(endsOn);
  if (start === null || end === null) {
    throw new RangeError('A day range takes two calendar days as YYYY-MM-DD');
  }
  // The earlier day first, so a range written backwards still reads forwards.
  const [first, last] = start.getTime() <= end.getTime() ? [start, end] : [end, start];
  return dayFormat(locale).formatRange(first, last);
}

function fact(key: SeasonFact['key'], value: string, locale: Locale): SeasonFact {
  return { key, label: translate(locale, LABELS[key]), value };
}

/**
 * The season's dated facts for `state` (decision 9), without the contribution: "When" from the start day
 * to the end day (the start day alone without an end day), "Registration opens" in `announced`, "Apply by"
 * in `registration_open`. None in `thanks` or without a featured season.
 */
export function seasonFacts(season: PublicSeason, state: HomeState, locale: Locale): SeasonFact[] {
  if (!FACT_STATES.has(state)) return [];
  const facts: SeasonFact[] = [];

  const start = dayOf(season.startsOn);
  if (start !== null && season.startsOn !== null) {
    const value =
      dayOf(season.endsOn) === null || season.endsOn === null
        ? dayFormat(locale).format(start)
        : dayRange(season.startsOn, season.endsOn, locale);
    facts.push(fact('when', value, locale));
  }

  const opens = dayOf(season.registrationOpensOn);
  if (state === 'announced' && opens !== null) {
    facts.push(fact('registration_opens', dayFormat(locale).format(opens), locale));
  }

  const closes = dayOf(season.registrationClosesOn);
  if (state === 'registration_open' && closes !== null) {
    facts.push(fact('apply_by', dayFormat(locale).format(closes), locale));
  }

  return facts;
}

/**
 * The contribution of each region of the season (decision 10), in the regions' order: its amount from minor
 * units in `locale`, or its note when it has no amount (A-08); a note given with an amount is its `note`. A region with neither is left out. With
 * `region` the visitor's detected region and a value for it, that region is `detected` and the rest are
 * `others`; otherwise nothing is detected and every region is in `others`.
 */
export function contributionOf(
  season: PublicSeason,
  region: string | null,
  locale: Locale,
): { detected: RegionContribution | null; others: RegionContribution[] } {
  const values = seasonValues(factsOf(season), locale);
  const all = season.costs.flatMap((cost): RegionContribution[] => {
    const value = values.get(`cost.${cost.region}`);
    if (value === undefined) return [];
    const name = cost.regionName[locale] ?? cost.regionName.en;
    // A note beside an amount is drawn under it; a note standing for the amount is the value itself.
    const note = values.get(`cost.${cost.region}.note`);
    const nameLang = fallbackLang(cost.regionName, locale);
    const noteLang = fallbackLang(cost.note ?? undefined, locale);
    return [
      {
        region: cost.region,
        name,
        value,
        ...(nameLang === undefined ? {} : { nameLang }),
        ...(note === undefined || note === value
          ? // A cost without an amount shows its note as its value, in the note's language.
            cost.amountMinor === null && noteLang !== undefined
            ? { valueLang: noteLang }
            : {}
          : { note, ...(noteLang === undefined ? {} : { noteLang }) }),
      },
    ];
  });
  const detected = region === null ? undefined : all.find((entry) => entry.region === region);
  if (detected === undefined) return { detected: null, others: all };
  return { detected, others: all.filter((entry) => entry !== detected) };
}
