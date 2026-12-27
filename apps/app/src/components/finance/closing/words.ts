/**
 * The words of the review queue, the reconciliations, the summary and the export pack
 * (docs/slices/P3-04.md): a reconciliation's state and balance, a column of the ledger and a source of a rate,
 * each a message key of `@platform/i18n`. The state of a contribution has its words in ../../trip/words.ts, which
 * the page of the contributions uses too.
 */
import type { ConversionSource } from '@platform/season/finance/rates';
import type {
  ReconciliationState,
  TeamBalance,
  TeamLedger,
  WaitingLine,
} from '@platform/season/finance/reconciliation';
import type { LedgerColumn } from '@platform/season/finance/report';
import type { Money } from '@platform/season/finance/money';
import type { PackState } from '@platform/season/finance/packs';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import { sourceText } from '../rates/words.ts';
import { dayHeading, daysNow, moneyText } from '../words.ts';

const STATE_WORDS: Readonly<Record<ReconciliationState, MessageKey>> = {
  confirmed: 'finance.reconcile.state.confirmed',
  reviewed: 'finance.reconcile.state.reviewed',
  returned: 'finance.reconcile.state.returned',
  closed: 'finance.reconcile.state.closed',
};

/**
 * Where a team's reconciliation stands in words: its state, or for a team without one, waiting on its
 * expenses and advances, ready for its leader to confirm, or with nothing to reconcile at all.
 */
export function reconciliationStateText(t: Translate, ledger: TeamLedger | undefined): string {
  const state = ledger?.reconciliation?.state ?? null;
  if (state !== null) return t(STATE_WORDS[state]);
  const pending = ledger?.pending ?? 0;
  if (pending > 0) return t('finance.reconcile.state.waiting', { count: String(pending) });
  return ledger === undefined || ledger.live.length === 0
    ? t('finance.reconcile.state.nothing')
    : t('finance.reconcile.state.open');
}

/** The tone of a reconciliation's badge: the word says the state, the tone only adds a dot. */
export function reconciliationTone(
  ledger: TeamLedger | undefined,
): 'neutral' | 'info' | 'ok' | 'warn' | 'danger' {
  switch (ledger?.reconciliation?.state ?? null) {
    case 'closed':
      return 'ok';
    case 'reviewed':
    case 'confirmed':
      return 'info';
    case 'returned':
      return 'warn';
    default:
      return (ledger?.pending ?? 0) === 0 && (ledger?.live.length ?? 0) > 0 ? 'warn' : 'neutral';
  }
}

const COLUMN_WORDS: Readonly<
  Record<LedgerColumn | 'item' | 'count' | 'file' | 'mdlPerUnit' | 'replaced' | 'inZip', MessageKey>
> = {
  day: 'finance.export.column.day',
  team: 'finance.export.column.team',
  category: 'finance.export.column.category',
  merchant: 'finance.export.column.merchant',
  amount: 'finance.export.column.amount',
  currency: 'finance.export.column.currency',
  baseAmount: 'finance.export.column.baseAmount',
  baseCurrency: 'finance.export.column.baseCurrency',
  rate: 'finance.export.column.rate',
  rateDay: 'finance.export.column.rateDay',
  rateSource: 'finance.export.column.rateSource',
  state: 'finance.export.column.state',
  document: 'finance.export.column.document',
  paidFrom: 'finance.export.column.paidFrom',
  author: 'finance.export.column.author',
  note: 'finance.export.column.note',
  corrects: 'finance.export.column.corrects',
  id: 'finance.export.column.id',
  item: 'finance.export.column.item',
  count: 'finance.export.column.count',
  file: 'finance.export.column.file',
  mdlPerUnit: 'finance.export.column.mdlPerUnit',
  replaced: 'finance.export.column.replaced',
  inZip: 'finance.export.column.inZip',
};

/** The header of a column of the export, which the form's choices name too. */
export function columnText(t: Translate, column: keyof typeof COLUMN_WORDS): string {
  return t(COLUMN_WORDS[column]);
}

const SOURCES: readonly ConversionSource[] = ['bnm', 'entered', 'same', 'none'];

/** Where a stored rate came from, in words; a source this list does not name is written as it is. */
export function rateSourceText(t: Translate, source: string): string {
  const known = SOURCES.find((each) => each === source);
  return known === undefined ? source : sourceText(t, known);
}

/** A balance nothing waits on, in words: cash to return, owed to the leader, or nothing either way. */
export function balanceText(
  t: Translate,
  locale: Locale,
  balance: number,
  currency: string,
): string {
  const amount = moneyText(locale, {
    amountMinor: Math.abs(balance),
    currency: currency as Money['currency'],
  });
  if (balance > 0) return t('finance.reconcile.toReturn', { amount });
  if (balance < 0) return t('finance.reconcile.owed', { amount });
  return t('finance.reconcile.even', { currency });
}

/** What has to happen first for the balance of a team with something waiting to be what it says. */
export function whenText(t: Translate, waiting: Omit<WaitingLine, 'currency'>): string {
  if (waiting.cash !== 0 && waiting.expenses !== 0) return t('finance.reconcile.when.both');
  if (waiting.cash !== 0) return t('finance.reconcile.when.confirmed');
  if (waiting.expenses !== 0) return t('finance.reconcile.when.accepted');
  return t('finance.reconcile.when.soFar');
}

/** What waits in a currency and is not counted, each with its amount: the cash, then the expenses. */
export function waitingParts(
  t: Translate,
  locale: Locale,
  { currency, waiting }: TeamBalance,
): { label: string; amount: string }[] {
  if (waiting === null) return [];
  const parts = [
    { label: t('finance.reconcile.notConfirmed'), amountMinor: waiting.cash },
    { label: t('finance.reconcile.notAccepted'), amountMinor: waiting.expenses },
  ];
  return parts
    .filter((part) => part.amountMinor !== 0)
    .map(({ label, amountMinor }) => ({
      label,
      amount: moneyText(locale, { amountMinor, currency }),
    }));
}

/**
 * The balance of a team in one currency, line by line. With nothing waiting it is the verdict (`balanceText`).
 * Until then it is what is not counted yet and the balance on the condition it needs, so that no page says who
 * owes whom before the cash is confirmed and the expenses are decided.
 */
export function balanceLines(t: Translate, locale: Locale, balance: TeamBalance): string[] {
  const { currency, waiting } = balance;
  if (waiting === null) return [balanceText(t, locale, balance.balance, currency)];
  const when = whenText(t, waiting);
  const amount = moneyText(locale, { amountMinor: Math.abs(balance.balance), currency });
  return [
    ...waitingParts(t, locale, balance).map((part) => `${part.label}: ${part.amount}`),
    balance.balance > 0
      ? t('finance.reconcile.toReturnIf', { when, amount })
      : balance.balance < 0
        ? t('finance.reconcile.owedIf', { when, amount })
        : t('finance.reconcile.evenIf', { when, currency }),
  ];
}

/** The state of a pack of photographs (docs/slices/P4-09.md). */
const PACK_WORDS: Readonly<Record<PackState, MessageKey>> = {
  asked: 'finance.pack.state.asked',
  making: 'finance.pack.state.making',
  ready: 'finance.pack.state.ready',
  failed: 'finance.pack.state.failed',
};

export function packStateText(t: Translate, state: PackState): string {
  return t(PACK_WORDS[state]);
}

/** The tone of a pack's badge: waiting, ready or failed. */
export function packTone(state: PackState): 'info' | 'ok' | 'danger' {
  if (state === 'ready') return 'ok';
  if (state === 'failed') return 'danger';
  return 'info';
}

/** The day of a moment, in the organisation's time: "10 August". */
export function momentDay(locale: Locale, at: Date): string {
  return dayHeading(locale, daysNow(at).today);
}
