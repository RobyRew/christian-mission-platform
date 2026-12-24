/**
 * What a person prepares for a season, as the rows under "Getting ready" (docs/slices/P1-22.md, 3.12): travel, the
 * contribution, what to bring, the rules and the surveys that wait, in this order whatever is done, so that a row keeps
 * its place. Each leads to the page it still has. The first one still missing that the person can give is the page's
 * main action. Pure: ./load.ts reads, this chooses the words.
 */
import { textIn } from '@platform/forms/definition';
import type { Locale, Translate } from '@platform/i18n';

import { CHECKLISTS_PATH, RULES_PATH } from '../checklists/paths.ts';
import { dayText, shortDay } from '../portal/words.ts';
import { withQuery } from '../staff/paths.ts';
import { ownSurveyPath } from '../surveys/paths.ts';
import { TRAVEL_PATH, travelFormPath } from '../trip/paths.ts';
import { plainMoneyText, stateText } from '../trip/words.ts';

import type { TripParts, TripSeason } from './load.ts';

/** One thing to prepare. */
export interface TripRow {
  key: string;
  label: string;
  description: string | undefined;
  href: string;
  /** `missing`: the person still has to give it; `done`; `open`: it waits for nobody on this page. */
  state: 'missing' | 'done' | 'open';
  /** The words of its button, when it is the first thing missing. */
  action: string;
}

/** A word that follows another in one line: "1,000 RON, not paid". */
function after(word: string, locale: Locale): string {
  const [first = '', ...rest] = word;
  return first.toLocaleLowerCase(locale) + rest.join('');
}

/** A person's arrival in one line: "1 August, 14:30, Example Airport". */
function arrivalText(
  travel: { arrivalOn: string; arrivalTime: string | null; arrivalPlace: string | null },
  locale: Locale,
): string {
  return [shortDay(travel.arrivalOn, locale), travel.arrivalTime, travel.arrivalPlace]
    .filter((part) => part !== null)
    .join(', ');
}

export function readyRows(
  season: TripSeason,
  parts: TripParts,
  a: { t: Translate; locale: Locale; url: URL },
): TripRow[] {
  const { t, locale, url } = a;
  const { trip, checklist, rules, surveys } = parts;
  const rows: TripRow[] = [];
  if (trip !== undefined) {
    const { travel, open, contribution } = trip;
    const missing = travel === null && open;
    rows.push({
      key: 'travel',
      label: t('trip.own.travel'),
      description:
        travel !== null
          ? arrivalText(travel, locale)
          : t(open ? 'trip.own.noTravel' : 'trip.own.noTravelClosed'),
      href: withQuery(open ? travelFormPath(season.slug) : TRAVEL_PATH, url),
      state: missing ? 'missing' : travel === null ? 'open' : 'done',
      action: t('portal.trip.addTravel'),
    });
    const { expected, state } = contribution;
    rows.push({
      key: 'contribution',
      label: t('trip.own.contribution'),
      // A voluntary contribution that was not given is not missing: the word alone says it.
      description:
        expected === null && state === 'pending'
          ? t('trip.contribution.voluntary')
          : expected === null
            ? stateText(t, state)
            : `${plainMoneyText(locale, expected)}, ${after(stateText(t, state), locale)}`,
      href: `${withQuery(TRAVEL_PATH, url)}#trip-${season.slug}-contribution`,
      state: state === 'pending' ? 'open' : 'done',
      action: '',
    });
  }
  if (checklist !== undefined && checklist.items > 0) {
    const { ticked, items } = checklist;
    rows.push({
      key: 'bring',
      label: t('getInvolved.packing'),
      description:
        ticked >= items
          ? t('checklists.allReady')
          : t('checklists.progress', { done: String(ticked), all: String(items) }),
      href: withQuery(CHECKLISTS_PATH, url, { season: season.id }),
      state: ticked >= items ? 'done' : 'missing',
      action: t('portal.trip.openList'),
    });
  }
  if (rules !== undefined && rules.rules !== null) {
    const { acknowledgedAt, earlierAt } = rules;
    rows.push({
      key: 'rules',
      label: t('checklists.rules.title'),
      description:
        acknowledgedAt !== null
          ? t('checklists.rules.state.done', {
              date: dayText(acknowledgedAt.toISOString().slice(0, 10), locale),
            })
          : t(
              earlierAt === null ? 'checklists.rules.state.todo' : 'checklists.rules.state.changed',
            ),
      href: withQuery(RULES_PATH, url),
      state: acknowledgedAt === null ? 'missing' : 'done',
      action: t('checklists.rules.open'),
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
      state: 'missing',
      action: t('portal.trip.answerSurvey'),
    });
  }
  return rows;
}

/** The first thing still missing: the page's main action. */
export function firstMissing(rows: readonly TripRow[]): TripRow | undefined {
  return rows.find((row) => row.state === 'missing');
}
