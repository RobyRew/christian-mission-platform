/**
 * The season's facts on the home page (docs/slices/P1-06.md, decisions 9 and 10; 05 §5 row 2): the dates
 * by state and the contribution by region. Drawn from the season, never typed into a block (P-176). A fact
 * whose day is missing is left out, never shown as a dash or as "to be announced".
 */
import { dayOf, daysText, dayText } from '@platform/content/dates';
import { fallbackLang } from '@platform/content/values';
import { dayIn } from '@platform/core/season/time';
import { seasonValues } from '@platform/core/season/variables';
import { translate, type Locale, type MessageKey } from '@platform/i18n';
import { siteDateLocale, yearsText } from '@platform/i18n/dates';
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

/** The facts of the home page (docs/slices/P1-22.md, 3.14): when, where, who can come and what it costs. */
export const FACTS_MOST = 4;

/** A fact as the home page draws it: its value, with a line under it. The label is read, not drawn. */
export interface HomeFact {
  key: 'when' | 'where' | 'who' | 'cost' | 'own';
  label: string;
  /** Nothing for the cost, which draws its regions (`Contribution.astro`). */
  value: string;
  /** None on an editor's own fact without one: from 64 rem its label is then drawn under the value. */
  note?: string | undefined;
  /** `en` where an English text stands in for the page's language (the element's `lang`). */
  labelLang?: 'en' | undefined;
  valueLang?: 'en' | undefined;
  noteLang?: 'en' | undefined;
}

/** A fact an editor wrote, its texts resolved, each with its `lang`. */
export type OwnFact = Pick<HomeFact, 'label' | 'value' | 'labelLang' | 'valueLang' | 'noteLang'> & {
  /** Empty without one. */
  note: string;
};

/** From how far away a day is written with its year: eleven months, as the calendar of the site writes it. */
const FAR_MS = 335 * 86_400_000;

/** The calendar day `day` for a reader at `now`, "31 May", with its year when it is far; null when it is not one. */
export function dayInWords(day: string | null, locale: Locale, now: Date): string | null {
  const at = dayOf(day);
  if (at === null) return null;
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    ...(Math.abs(at.getTime() - now.getTime()) > FAR_MS ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(at);
}

/**
 * The facts of the home page, at most four: when, with the training day under it while it is to come; where; who can
 * come; and the cost, when `costs`. What the season does not say is left out, and the editor's own facts (`own`) take
 * the places that leaves, in their order.
 *
 * Where: the season's place. An editor's fact named like it gives the line under it, or stands for it when the season
 * has no place, so the page never says where twice.
 */
export function homeFacts(options: {
  season: PublicSeason | null;
  state: HomeState;
  locale: Locale;
  now: Date;
  costs: boolean;
  own: readonly OwnFact[];
}): HomeFact[] {
  const { season, state, locale, now, costs, own } = options;
  const facts: HomeFact[] = [];
  const dated = season === null ? [] : seasonFacts(season, state, locale);

  const when = dated.find(({ key }) => key === 'when');
  if (season !== null && when !== undefined) {
    const today = dayIn(now, season.timeZone) ?? '';
    const training = dayInWords(season.trainingDay, locale, now);
    facts.push({
      ...when,
      key: 'when',
      ...(training !== null && today <= (season.trainingDay ?? '')
        ? { note: translate(locale, 'home.facts.training', { day: training }) }
        : {}),
    });
  }

  const label = translate(locale, 'home.facts.where');
  const same = (text: string): boolean =>
    text.trim().toLocaleLowerCase(locale) === label.toLocaleLowerCase(locale);
  const written = own.find((fact) => same(fact.label));
  const place = (season?.place?.[locale] ?? season?.place?.en ?? '').trim();
  if (place !== '') {
    // The editor's line under the season's place, or without one the editor's own words for where.
    const [note, noteLang] =
      written?.note === ''
        ? ([written.value, written.valueLang] as const)
        : ([written?.note, written?.noteLang] as const);
    facts.push({
      key: 'where',
      label,
      value: place,
      valueLang: fallbackLang(season?.place ?? undefined, locale),
      ...(note === undefined || note === place ? {} : { note, noteLang }),
    });
  } else if (written !== undefined) {
    const { value, note, valueLang, noteLang } = written;
    facts.push({
      key: 'where',
      label,
      value,
      valueLang,
      ...(note === '' ? {} : { note, noteLang }),
    });
  }

  const who = dated.find(({ key }) => key === 'who');
  if (who !== undefined) facts.push({ ...who, key: 'who' });
  if (costs) facts.push({ key: 'cost', label: translate(locale, 'home.facts.cost'), value: '' });

  const others = own
    .filter((fact) => fact !== written)
    .map(({ note, ...fact }): HomeFact => ({
      key: 'own',
      ...fact,
      ...(note === '' ? {} : { note }),
    }));
  return [...facts, ...others].slice(0, FACTS_MOST);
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
