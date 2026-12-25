/**
 * The facts of a season as a card lists them (`Facts.astro`), in one order wherever they are drawn: its days, its
 * training, who can come, until when it takes applications, by when they are answered, by when the travel details
 * are due, and what is given for it and by when. A fact the season does not have is left out, and so is a day it
 * does not promise (docs/slices/P1-22.md, P-297). The card beside the form draws them (`SeasonCard.astro`), and so
 * does the page of a guardian (`components/guardian/`), who has nothing left to apply for and is not told the last
 * day.
 */
import { formatDate } from '@platform/forms/format';
import type { Locale, Translate } from '@platform/i18n';
import { yearsText } from '@platform/i18n/dates';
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
  /** What is said of them all, last: by when the contribution is due. */
  note?: string;
}

/** What a list of facts is made of: the dates, the place, the age and the costs of a season's card. */
export type SeasonFacts = Pick<
  SeasonCard,
  | 'startsOn'
  | 'endsOn'
  | 'trainingDay'
  | 'closesOn'
  | 'place'
  | 'costs'
  | 'statedAge'
  | 'answersOn'
  | 'contributionDueOn'
  | 'travelDueOn'
>;

/** The age the season says, as it is written ("16 years"); `undefined` when it says none. */
export function ageText(statedAge: number | null, locale: Locale): string | undefined {
  return statedAge === null ? undefined : yearsText(statedAge, locale);
}

export function factsOf(season: SeasonFacts, locale: Locale, t: Translate): Fact[] {
  const { startsOn, endsOn, trainingDay, closesOn, place, costs } = season;
  const { statedAge, answersOn, contributionDueOn, travelDueOn } = season;
  const by = (day: string): string => t('applyOne.season.by', { day: formatDate(day, locale) });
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
  const age = ageText(statedAge, locale);
  if (age !== undefined) {
    facts.push({
      icon: 'users',
      name: t('home.facts.who'),
      lines: [t('season.fromAge', { age })],
    });
  }
  if (closesOn !== null) {
    facts.push({
      icon: 'clock',
      name: t('applyOne.season.closes'),
      lines: [formatDate(closesOn, locale)],
    });
  }
  if (answersOn !== null) {
    facts.push({ icon: 'message', name: t('applyOne.season.answer'), lines: [by(answersOn)] });
  }
  if (travelDueOn !== null) {
    facts.push({ icon: 'globe', name: t('applyOne.season.travel'), lines: [by(travelDueOn)] });
  }
  const amounts = costs.flatMap((cost) => {
    const amount = cost.amount ?? cost.note;
    return amount === null ? [] : [{ amount, region: cost.region }];
  });
  // The one region's amount says enough; more than one is a line for each, last on the card.
  const [only] = amounts;
  const due = contributionDueOn === null ? undefined : by(contributionDueOn);
  if (only !== undefined || due !== undefined) {
    facts.push({
      icon: 'tag',
      name: t('applyOne.season.cost'),
      ...(amounts.length > 1
        ? { lines: [], regions: amounts }
        : { lines: only === undefined ? [] : [only.amount] }),
      ...(due === undefined ? {} : { note: due }),
    });
  }
  return facts;
}
