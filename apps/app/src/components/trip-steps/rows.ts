/**
 * What a season still asks of a person, as the rows under "Getting ready" (docs/slices/P1-22.md, 3.12): the travel, the
 * contribution, the rules and the surveys that wait. A thing that was given is no row any more: it stands in its own part
 * of the page. The first of them that can be given here is the page's one orange button; the contribution is given to the
 * team and never here, so its row says how much and by when. Each day the season promises is said here and nowhere else
 * on the page. Pure: ./load.ts reads, this chooses the words.
 */
import { textIn } from '@platform/forms/definition';
import type { Locale, Translate } from '@platform/i18n';

import { shortDay } from '../portal/words.ts';
import { withQuery } from '../staff/paths.ts';
import { ownSurveyPath } from '../surveys/paths.ts';
import { travelFormPath } from '../trip/paths.ts';
import { plainMoneyText } from '../trip/words.ts';

import type { TripParts, TripSeason } from './load.ts';

/** One thing that is missing. */
export interface TripRow {
  key: string;
  label: string;
  description: string | undefined;
  /** Where it is given; none for what is not given here. */
  href: string | undefined;
  /** The words of the page's main button when this is the first thing missing; none where the button stands lower. */
  action: string | undefined;
}

export function missingRows(
  season: Pick<TripSeason, 'slug' | 'travelDueOn' | 'contributionDueOn'>,
  parts: Pick<TripParts, 'trip' | 'rules' | 'surveys'>,
  a: { t: Translate; locale: Locale; url: URL },
): TripRow[] {
  const { t, locale, url } = a;
  const { trip, rules, surveys } = parts;
  const rows: TripRow[] = [];
  if (trip?.travel === null && trip.open) {
    rows.push({
      key: 'travel',
      label: t('applicationPage.second.travel'),
      description:
        season.travelDueOn === null
          ? undefined
          : t('portal.today.by', { date: shortDay(season.travelDueOn, locale) }),
      href: withQuery(travelFormPath(season.slug), url),
      action: t('portal.trip.addTravel'),
    });
  }
  if (trip !== undefined && owes(trip)) {
    const amount = plainMoneyText(locale, trip.contribution.expected);
    const sum =
      season.contributionDueOn === null
        ? amount
        : t('portal.today.amountBy', {
            amount,
            date: shortDay(season.contributionDueOn, locale),
          });
    rows.push({
      key: 'contribution',
      label: t('trip.own.contribution'),
      description: `${sum}. ${t('trip.own.contributionHint')}`,
      href: undefined,
      action: undefined,
    });
  }
  if (rules !== undefined && isToRead(rules)) {
    rows.push({
      key: 'rules',
      label: t('checklists.rules.open'),
      description: rules.own.earlierAt === null ? undefined : t('checklists.rules.state.changed'),
      href: '#rules',
      action: undefined,
    });
  }
  for (const { survey } of surveys) {
    rows.push({
      key: `survey-${survey.id}`,
      label: textIn(survey.title, locale),
      description:
        survey.closesOn === null
          ? t('portal.waiting.survey')
          : t('portal.waiting.surveyUntil', { date: shortDay(survey.closesOn, locale) }),
      href: withQuery(ownSurveyPath(survey.id), url),
      action: t('portal.trip.answerSurvey'),
    });
  }
  return rows;
}

type Trip = NonNullable<TripParts['trip']>;
type Owed = Trip & { contribution: { expected: NonNullable<Trip['contribution']['expected']> } };

/** Whether an amount is expected of the person and not given yet. A voluntary contribution is never missing. */
export function owes(trip: Trip): trip is Owed {
  return trip.contribution.expected !== null && trip.contribution.state === 'pending';
}

/** Whether there are rules the person has not read in this version. */
export function isToRead(rules: NonNullable<TripParts['rules']>): boolean {
  return rules.own.rules !== null && rules.own.acknowledgedAt === null;
}

/** The first thing missing that can be given here: the page's main action. */
export function firstMissing(rows: readonly TripRow[]): TripRow | undefined {
  return rows.find((row) => row.href !== undefined);
}
