/**
 * The season's facts on the home page (docs/slices/P1-06.md, decisions 9 and 10; 05 §5 row 2): the dates
 * by state and the contribution by region. Drawn from the season, never typed into a block (P-176). A fact
 * whose day is missing is left out, never shown as a dash or as "to be announced".
 */
import { daysText, dayText } from '@platform/content/dates';
import { fallbackLang } from '@platform/content/values';
import { seasonValues } from '@platform/core/season/variables';
import { translate, type Locale, type MessageKey } from '@platform/i18n';
import { yearsText } from '@platform/i18n/dates';
import { factsOf, type PublicSeason } from '@platform/season/public';

import type { HomeState } from './compose.ts';

/** Written in `@platform/content/dates`, which the pictures of a season use too (docs/slices/P1-21.md). */
export { dayRange } from '@platform/content/dates';

export interface SeasonFact {
  key: 'when' | 'registration_opens' | 'apply_by' | 'who' | 'contribution';
  label: string;
  value: string;
  /** A line under the value. */
  note?: string;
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

/** The age of majority (APL-08): under it a parent or guardian agrees first. */
const ADULT_AGE = 18;

const LABELS: Record<SeasonFact['key'], MessageKey> = {
  when: 'home.facts.when',
  registration_opens: 'home.facts.registrationOpens',
  apply_by: 'home.facts.applyBy',
  who: 'home.facts.who',
  contribution: 'home.facts.contribution',
};

function fact(key: SeasonFact['key'], value: string, locale: Locale): SeasonFact {
  return { key, label: translate(locale, LABELS[key]), value };
}

/**
 * The season's dated facts for `state` (decision 9), without the contribution: "When" from the start day
 * to the end day (the start day alone without an end day), "Registration opens" in `announced`, "Apply by"
 * in `registration_open`, and in both of them the age the season says (docs/slices/P1-22.md, P-297), with what a
 * minor needs under it. None in `thanks` or without a featured season.
 */
export function seasonFacts(season: PublicSeason, state: HomeState, locale: Locale): SeasonFact[] {
  if (!FACT_STATES.has(state)) return [];
  const facts: SeasonFact[] = [];

  const when = daysText(season.startsOn, season.endsOn, locale);
  if (when !== null) facts.push(fact('when', when, locale));

  const opens = dayText(season.registrationOpensOn, locale);
  if (state === 'announced' && opens !== null) {
    facts.push(fact('registration_opens', opens, locale));
  }

  const closes = dayText(season.registrationClosesOn, locale);
  if (state === 'registration_open' && closes !== null) {
    facts.push(fact('apply_by', closes, locale));
  }

  // Who may come is asked before applying, and no more once applications have closed.
  if ((state === 'announced' || state === 'registration_open') && season.statedAge !== null) {
    const age = yearsText(season.statedAge, locale);
    facts.push({
      ...fact('who', translate(locale, 'season.fromAge', { age }), locale),
      ...(season.statedAge < ADULT_AGE ? { note: translate(locale, 'home.facts.minors') } : {}),
    });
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
