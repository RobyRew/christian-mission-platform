/**
 * The values a form of the season editor is drawn with, by the names of its fields (src/components/
 * season-editor/form.ts): what is stored, or, for the form whose post was refused as `invalid`, what was
 * posted (docs/slices/P1-01.md, part 2, ruling 26), read by `postedValues` of ../staff/form.ts
 * (docs/slices/P1-04.md, ruling 47).
 */
import { DEFAULT_TIME_ZONE } from '@platform/core/season/time';
import type { Region, Season, SeasonCost, SeasonWords } from '@platform/season/store';

import type { Values } from '../staff/form.ts';

import { amountInUnits } from './form.ts';

export type { Values };

/** A text in the three languages, as the store reads it. */
type Translated = Season['name'];

/** A translated text as the three fields `<name>.en`, `<name>.ro` and `<name>.es`. */
export function translatedValues(name: string, text: Translated | null | undefined): Values {
  return {
    [`${name}.en`]: text?.en ?? '',
    [`${name}.ro`]: text?.ro ?? '',
    [`${name}.es`]: text?.es ?? '',
  };
}

/** The time zone a new season's form starts with: the organisation's, as the seed's seasons have it. */
export { DEFAULT_TIME_ZONE };

/** The identity, dates and training of a season. */
export function seasonValues(season: Season): Values {
  return {
    slug: season.slug,
    ...translatedValues('name', season.name),
    ...translatedValues('place', season.place),
    time_zone: season.timeZone,
    registration_opens_on: season.registrationOpensOn ?? '',
    registration_closes_on: season.registrationClosesOn ?? '',
    training_day: season.trainingDay ?? '',
    starts_on: season.startsOn ?? '',
    ends_on: season.endsOn ?? '',
    evaluation_day: season.evaluationDay ?? '',
    answers_on: season.answersOn ?? '',
    contribution_due_on: season.contributionDueOn ?? '',
    travel_due_on: season.travelDueOn ?? '',
    start_hour: season.startHour ?? '',
    training_venue: season.trainingVenue ?? '',
    training_address: season.trainingAddress ?? '',
    training_hour: season.trainingHour ?? '',
  };
}

/** The empty form of a new season. */
export function newSeasonValues(): Values {
  return { time_zone: DEFAULT_TIME_ZONE };
}

/** The two ages of a season: the one that is said, and the lowest that is taken, which only staff see. */
export function agesValues(season: Season, lowest: number | null): Values {
  return {
    stated_age: season.statedAge === null ? '' : String(season.statedAge),
    lowest_age: lowest === null ? '' : String(lowest),
  };
}

/** The cost of a region: the amount in units, the currency and the note. */
export function costValues(cost: SeasonCost | undefined): Values {
  return {
    amount_minor:
      cost?.amountMinor === null || cost?.amountMinor === undefined || cost.currency === null
        ? ''
        : amountInUnits(cost.amountMinor, cost.currency),
    currency: cost?.currency ?? '',
    ...translatedValues('note', cost?.note),
  };
}

/** The words of one public state. */
export function wordsValues(words: SeasonWords | undefined): Values {
  return {
    ...translatedValues('headline', words?.headline),
    ...translatedValues('sentence', words?.sentence),
  };
}

/** The alternative text of the hero; `decorative` when it has none. */
export function altValues(alt: Translated | null): Values {
  return { ...translatedValues('hero_alt', alt), decorative: alt === null ? 'yes' : '' };
}

/** A region as its form shows it; the countries as their codes separated by spaces. */
export function regionValues(region: Region): Values {
  return {
    key: region.key,
    ...translatedValues('name', region.name),
    position: String(region.position),
    countries: region.countries.join(' '),
  };
}
