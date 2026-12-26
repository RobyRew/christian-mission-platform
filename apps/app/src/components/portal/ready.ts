/**
 * What a person has given already for their season, each in a few words, for Today before camp (docs/slices/P1-23.md,
 * section 7; the picture of who came before). Pure: ./waiting.ts and ./before.ts read. What is still missing is no line
 * here: it is asked for by its own card or row. A contribution with nothing left to give is said in the same words
 * whether it was paid, given as a scholarship, waived or voluntary (docs/slices/P1-24.md, 2.3, rule 10).
 */
import { type ChildSize, HELP_DURING } from '@platform/apply/options';
import type { Locale, Translate } from '@platform/i18n';

import { owes } from '../trip-steps/rows.ts';
import type { OwnShirt } from '../trip/load.ts';
import { sizeText } from '../trip/words.ts';

import type { KeptAnswers } from './today.ts';
import type { Given } from './waiting.ts';
import { shortDay } from './words.ts';

export function readyFacts(
  given: Given | undefined,
  shirt: OwnShirt | undefined,
  season: string,
  { t, locale }: { t: Translate; locale: Locale },
): string[] {
  const facts: string[] = [];
  const trip = given?.trips.find((each) => each.season === season);
  if (trip !== undefined && !owes(trip)) facts.push(t('portal.today.have.given'));
  if (given?.rules !== undefined && given.rules.acknowledgedAt !== null) {
    facts.push(t('portal.today.have.rules'));
  }
  const travel = trip?.travel ?? null;
  if (travel !== null) {
    const day = shortDay(travel.arrivalOn, locale);
    const when = travel.arrivalTime === null ? day : `${day}, ${travel.arrivalTime}`;
    facts.push(t('portal.today.have.arrive', { when }));
  }
  const list = given?.lists.find((each) => each.id === season);
  if (list !== undefined && list.items > 0 && list.ticked >= list.items) {
    facts.push(t('portal.today.have.packed'));
  }
  const size = shirt?.size ?? null;
  if (size !== null) facts.push(`${t('trip.own.shirt')}, ${letters(t, size)}`);
  return facts;
}

/** The letters of a size are the same in every language; a child's size is said in words. */
function letters(t: Translate, size: string): string {
  return size.includes('-') ? sizeText(t, size as ChildSize) : size.toUpperCase();
}

/** The most of what somebody helps with that is named: the line says what is kept, and lists none of it whole. */
const HELPS_MOST = 3;

/**
 * What the person's next application starts from, on one line: how they help, and their T-shirt. Nothing for somebody
 * whose last one says neither.
 */
export function keptFacts(
  kept: KeptAnswers,
  { t, locale }: { t: Translate; locale: Locale },
): string | undefined {
  const helps = HELP_DURING.filter((each) => each !== 'other' && kept.helps.includes(each))
    .slice(0, HELPS_MOST)
    .map((each, index) => {
      const name = t(`apply.option.helpDuring.${each}`);
      return index === 0 ? name : name.toLocaleLowerCase(locale);
    });
  // After another word it is written small, but for the T-shirt in English, which keeps its capital.
  const shirt = t('trip.own.shirt');
  const named = helps.length === 0 || locale === 'en' ? shirt : shirt.toLocaleLowerCase(locale);
  const facts = [...helps, ...(kept.size === null ? [] : [`${named} ${letters(t, kept.size)}`])];
  return facts.length === 0 ? undefined : facts.join(', ');
}
