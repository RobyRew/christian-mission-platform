/**
 * The words round an open expense that are made of more than one fact (docs/slices/P1-22.md, 3.6): who decided on it and
 * when, how it was paid, and what somebody else decided while the reader's own answer was on its way.
 */
import type { ExpenseDetail, ExpenseEvent, PaidFrom } from '@platform/season/finance/expenses';
import type { MoneyPerson } from '@platform/season/finance/money';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { DEFAULT_TIME_ZONE } from '../../season-editor/values.ts';
import { dayHeading, personText } from '../words.ts';

/** The day of a moment in the organisation's time zone, `YYYY-MM-DD`. */
export function dayOfTime(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}

const PAID: Readonly<Record<PaidFrom, MessageKey>> = {
  advance: 'finance.open.paid.advance',
  own: 'finance.open.paid.own',
  other: 'finance.open.paid.other',
};

export function paidLine(
  t: Translate,
  locale: Locale,
  paidFrom: PaidFrom,
  spentOn: string,
): string {
  return t(PAID[paidFrom], { day: dayHeading(locale, spentOn) });
}

type Decided = 'accepted' | 'queried' | 'rejected';
const isDecision = (event: ExpenseEvent): event is ExpenseEvent & { kind: Decided } =>
  event.kind === 'accepted' || event.kind === 'queried' || event.kind === 'rejected';

/** The last decision on it, when nothing was sent after it. */
export function decisionOn(
  expense: Pick<ExpenseDetail, 'events'>,
): (ExpenseEvent & { kind: Decided }) | undefined {
  const last = expense.events.at(-1);
  return last !== undefined && isDecision(last) ? last : undefined;
}

const DECIDED = {
  accepted: 'finance.open.accepted',
  rejected: 'finance.open.rejected',
} as const satisfies Partial<Record<Decided, MessageKey>>;

/** "Accepted by Anna Example, 17 June"; nothing for one that nobody accepted or rejected. */
export function decidedLine(
  t: Translate,
  locale: Locale,
  expense: Pick<ExpenseDetail, 'events'>,
  names: ReadonlyMap<string, MoneyPerson>,
): string | undefined {
  const decision = decisionOn(expense);
  if (decision === undefined || decision.kind === 'queried') return undefined;
  return t(DECIDED[decision.kind], {
    name: personText(t, names, decision.person),
    day: dayHeading(locale, dayOfTime(decision.at)),
  });
}

const FASTER: Readonly<Record<Decided, MessageKey>> = {
  accepted: 'finance.open.faster.accepted',
  queried: 'finance.open.faster.queried',
  rejected: 'finance.open.faster.rejected',
};

/** What somebody else answered first, for the reader whose own answer was refused because of it. */
export function fasterText(
  t: Translate,
  locale: Locale,
  expense: Pick<ExpenseDetail, 'events'>,
  names: ReadonlyMap<string, MoneyPerson>,
  reader: string,
): string | undefined {
  const decision = decisionOn(expense);
  if (decision === undefined || decision.person === reader) return undefined;
  return t(FASTER[decision.kind], {
    name: personText(t, names, decision.person),
    time: new Intl.DateTimeFormat(siteDateLocale(locale), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: DEFAULT_TIME_ZONE,
    }).format(decision.at),
  });
}
