/**
 * The facts of a season as a card lists them (`Facts.astro`), in one order wherever they are drawn: its days, its
 * training, until when it takes applications, and what is given for it. A fact the season does not have is left
 * out. The card beside the form draws them (`SeasonCard.astro`), and so does the page of a guardian
 * (`components/guardian/`), who has nothing left to apply for and is not told the last day.
 */
import { formatDate } from '@platform/forms/format';
import type { Locale, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { daysText } from '../../application/days.ts';
import type { SeasonCard } from '../one.ts';

/** One fact: a mark, a name, and a line or more. */
export interface Fact {
  icon: IconName;
  name: string;
  lines: string[];
  /** The amounts of the regions, a line each, over the whole width of the card. */
  regions?: { amount: string; region: string }[];
}

/** What a list of facts is made of: the dates, the place and the costs of a season's card. */
export type SeasonFacts = Pick<
  SeasonCard,
  'startsOn' | 'endsOn' | 'trainingDay' | 'closesOn' | 'place' | 'costs'
>;

export function factsOf(season: SeasonFacts, locale: Locale, t: Translate): Fact[] {
  const { startsOn, endsOn, trainingDay, closesOn, place, costs } = season;
  const facts: Fact[] = [];
  if (startsOn !== null) {
    const days = daysText({ from: startsOn, to: endsOn ?? startsOn }, locale);
    facts.push({ icon: 'calendar', name: t('applyOne.season.dates'), lines: [days] });
  }
  if (place !== null || trainingDay !== null) {
    const lines = [trainingDay === null ? null : formatDate(trainingDay, locale), place];
    facts.push({
      icon: 'pin',
      name: t('applyOne.season.training'),
      lines: lines.filter((line) => line !== null),
    });
  }
  if (closesOn !== null) {
    facts.push({
      icon: 'clock',
      name: t('applyOne.season.closes'),
      lines: [formatDate(closesOn, locale)],
    });
  }
  const amounts = costs.flatMap((cost) => {
    const amount = cost.amount ?? cost.note;
    return amount === null ? [] : [{ amount, region: cost.region }];
  });
  // The one region's amount says enough; more than one is a line for each, last on the card.
  const [only] = amounts;
  if (only !== undefined) {
    facts.push({
      icon: 'tag',
      name: t('applyOne.season.cost'),
      ...(amounts.length > 1 ? { lines: [], regions: amounts } : { lines: [only.amount] }),
    });
  }
  return facts;
}
