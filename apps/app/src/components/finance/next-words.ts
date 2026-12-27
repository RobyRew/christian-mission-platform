/**
 * The words of what comes next with the money of a team (./next.ts; docs/slices/P1-23.md, picture 32): one line that
 * names whoever does it, with the face beside it, and of the four steps that close a team.
 */
import type { MoneyPerson } from '@platform/season/finance/money';
import { type Locale, plural, type Translate } from '@platform/i18n';

import { initialsOf } from '../../portal/person.ts';
import { momentDay } from './closing/words.ts';
import { type NextStep } from './next.ts';

/** The face beside the line: a person's, the reader's own, a place for a leader who is not chosen, or none. */
export type NextFace =
  | { kind: 'person'; initials: string }
  | { kind: 'reader' }
  | { kind: 'missing' }
  | { kind: 'none' };

export interface NextLine {
  text: string;
  face: NextFace;
  /** Whether it is the reader who does it. */
  mine: boolean;
  /** Something is missing that somebody of the office gives. */
  warns: boolean;
}

export function nextLine(
  t: Translate,
  locale: Locale,
  names: ReadonlyMap<string, MoneyPerson>,
  next: NextStep,
): NextLine {
  const line = (text: string, person: string | null, mine = false): NextLine => {
    const known = person === null ? undefined : names.get(person);
    return {
      text,
      mine,
      warns: false,
      face: mine
        ? { kind: 'reader' }
        : known === undefined
          ? { kind: 'none' }
          : {
              kind: 'person',
              initials: initialsOf({ given: known.givenName, family: known.familyName }),
            },
    };
  };
  /** The words that name `person`, or the ones that name nobody when the reader does not see who it is. */
  const about = (
    person: string | null,
    named: Parameters<Translate>[0],
    unnamed: Parameters<Translate>[0],
  ): NextLine => {
    const known = person === null ? undefined : names.get(person);
    return known === undefined
      ? line(t(unnamed), null)
      : line(t(named, { name: known.givenName }), known.id);
  };
  switch (next.step) {
    case 'review': {
      const count = String(next.count);
      return next.mine
        ? line(t(plural(locale, 'finance.next.review', next.count), { count }), null, true)
        : line(t(plural(locale, 'finance.next.toReview', next.count), { count }), null);
    }
    case 'answer':
      return next.mine
        ? line(t('finance.next.youAnswer'), null, true)
        : about(next.person, 'finance.next.answer', 'finance.next.someoneAnswers');
    case 'cash':
      return about(next.person, 'finance.next.cash', 'finance.next.someoneCash');
    case 'send': {
      const count = String(next.count);
      if (next.mine) {
        return line(t(plural(locale, 'finance.next.youSend', next.count), { count }), null, true);
      }
      const known = names.get(next.person);
      return known === undefined
        ? line(t(plural(locale, 'finance.next.toSend', next.count), { count }), null)
        : line(
            t(plural(locale, 'finance.next.send', next.count), { name: known.givenName, count }),
            known.id,
          );
    }
    case 'sum':
      return next.again
        ? about(next.person, 'finance.next.sumAgain', 'finance.next.someoneSum')
        : about(next.person, 'finance.next.sum', 'finance.next.someoneSum');
    case 'read':
      return line(t(next.mine ? 'finance.next.youRead' : 'finance.next.read'), null, next.mine);
    case 'close':
      return line(t(next.mine ? 'finance.next.youClose' : 'finance.next.close'), null, next.mine);
    case 'closed':
      return line(
        next.on === null
          ? t('finance.next.closed')
          : t('finance.next.closedOn', { day: momentDay(locale, next.on) }),
        null,
      );
    case 'leader':
      return {
        text: t('finance.next.leader'),
        face: { kind: 'missing' },
        mine: false,
        warns: true,
      };
    case 'opening':
      return line(t('finance.next.opening'), null);
    case 'hand': {
      const known = names.get(next.person);
      if (known === undefined) return line(t('finance.next.none'), null);
      return next.mine
        ? line(t('finance.next.youHand'), null, true)
        : line(t('finance.next.hand', { name: known.givenName }), known.id);
    }
    case 'has':
      return about(next.person, 'finance.next.has', 'finance.next.none');
    case 'none':
      return line(t('finance.next.none'), null);
  }
}
