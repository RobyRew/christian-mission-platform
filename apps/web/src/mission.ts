/**
 * What the Mission page shows of the featured season above its blocks (docs/slices/P1-07.md, decision 7):
 * the season's name, its dates, the training's details and the contribution by region.
 *
 * Every value comes from the values map of the page (`seasonValues`), so dates and money are written once and
 * alike in the season section and in the block texts (I18N-03). A day without a value is omitted, and so is
 * a cost without one.
 */
import type { Values } from '@platform/content/values';
import type { Locale, MessageKey } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

export interface MissionFacts {
  /** The season's name in the locale, else in English. */
  name: string;
  /** The days in the order of decision 7, each with its label; a day without a value is omitted. */
  dates: { label: MessageKey; value: string }[];
  /** The training's venue, address and hour, those that are given; null when none is. */
  training: { venue?: string; address?: string; hour?: string } | null;
  /** The contribution by region, in the regions' order; a cost without a value is omitted. */
  costs: { region: string; regionName: string; value: string; note?: string }[];
}

/** The days of decision 7, in its order: each variable with the label of its line. */
const DAYS: readonly (readonly [string, MessageKey])[] = [
  ['season.registration_opens', 'mission.date.registrationOpens'],
  ['season.registration_closes', 'mission.date.registrationCloses'],
  ['season.training_day', 'mission.date.trainingDay'],
  ['season.start', 'mission.date.start'],
  ['season.end', 'mission.date.end'],
  ['season.evaluation_day', 'mission.date.evaluationDay'],
];

/** A text in each language, as the season gives its name and its regions' names. */
type Translated = PublicSeason['name'];

/** `text` in `locale`, else in English: a blank spelling counts as none. */
function inLocale(text: Translated, locale: Locale): string {
  const own = text[locale];
  return own !== undefined && own !== '' ? own : text.en;
}

/** The season section of the Mission page for `season`, with the page's `values` (decision 7). */
export function missionFacts(season: PublicSeason, locale: Locale, values: Values): MissionFacts {
  const dates = DAYS.flatMap(([name, label]) => {
    const value = values.get(name);
    return value === undefined ? [] : [{ label, value }];
  });

  const venue = values.get('season.training_venue');
  const address = values.get('season.training_address');
  const hour = values.get('season.training_hour');
  const training =
    venue === undefined && address === undefined && hour === undefined
      ? null
      : {
          ...(venue === undefined ? {} : { venue }),
          ...(address === undefined ? {} : { address }),
          ...(hour === undefined ? {} : { hour }),
        };

  const costs = season.costs.flatMap((cost) => {
    const value = values.get(`cost.${cost.region}`);
    if (value === undefined) return [];
    const note = values.get(`cost.${cost.region}.note`);
    // The note stands beneath an amount; a cost without an amount shows its note as its value.
    const beneath = cost.amountMinor !== null && note !== undefined && note !== value;
    return [
      {
        region: cost.region,
        regionName: inLocale(cost.regionName, locale),
        value,
        ...(beneath ? { note } : {}),
      },
    ];
  });

  return { name: inLocale(season.name, locale), dates, training, costs };
}
