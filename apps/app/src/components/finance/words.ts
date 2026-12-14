/**
 * The words of the money pages (docs/slices/P3-01.md): a state, a document type, a way of paying, an event,
 * an amount, a day, a person, a refusal and the line after an action, each a message key of
 * `@platform/i18n` or a format of `Intl` in the reader's language.
 */
import type { FinanceErrorCode } from '@platform/season/finance/errors';
import type {
  ExpenseDocument,
  ExpenseEventKind,
  ExpenseState,
  PaidFrom,
} from '@platform/season/finance/expenses';
import { MINOR_DIGITS, type Money, type MoneyPerson } from '@platform/season/finance/money';
import type { CaptureFill, FillSource } from '@platform/season/finance/receipts';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

const STATE_WORDS: Readonly<Record<ExpenseState, MessageKey>> = {
  draft: 'finance.state.draft',
  submitted: 'finance.state.submitted',
  accepted: 'finance.state.accepted',
  queried: 'finance.state.queried',
  rejected: 'finance.state.rejected',
};

/** An expense's state in words. */
export function stateText(t: Translate, state: ExpenseState): string {
  return t(STATE_WORDS[state]);
}

/** The tone of a state's badge: the word says the state, the tone only adds a dot. */
export function stateTone(state: ExpenseState): 'neutral' | 'info' | 'ok' | 'warn' | 'danger' {
  switch (state) {
    case 'draft':
      return 'neutral';
    case 'submitted':
      return 'info';
    case 'accepted':
      return 'ok';
    case 'queried':
      return 'warn';
    case 'rejected':
      return 'danger';
  }
}

const DOCUMENT_WORDS: Readonly<Record<ExpenseDocument, MessageKey>> = {
  fiscal_receipt: 'finance.document.fiscal_receipt',
  invoice: 'finance.document.invoice',
  voucher: 'finance.document.voucher',
  none: 'finance.document.none',
};

export function documentText(t: Translate, document: ExpenseDocument): string {
  return t(DOCUMENT_WORDS[document]);
}

const PAID_WORDS: Readonly<Record<PaidFrom, MessageKey>> = {
  advance: 'finance.paidFrom.advance',
  own: 'finance.paidFrom.own',
  other: 'finance.paidFrom.other',
};

export function paidText(t: Translate, paidFrom: PaidFrom): string {
  return t(PAID_WORDS[paidFrom]);
}

const EVENT_WORDS: Readonly<Record<ExpenseEventKind, MessageKey>> = {
  submitted: 'finance.event.submitted',
  answered: 'finance.event.answered',
  accepted: 'finance.event.accepted',
  queried: 'finance.event.queried',
  rejected: 'finance.event.rejected',
};

export function eventText(t: Translate, kind: ExpenseEventKind): string {
  return t(EVENT_WORDS[kind]);
}

/** An amount in minor units written as its currency is written in the reader's language. */
export function moneyText(locale: Locale, money: Money): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: money.currency,
    minimumFractionDigits: MINOR_DIGITS,
    maximumFractionDigits: MINOR_DIGITS,
  }).format(money.amountMinor / 10 ** MINOR_DIGITS);
}

/** Several amounts, one per currency, on one line; a dash for none. */
export function moniesText(locale: Locale, monies: readonly Money[]): string {
  return monies.length === 0 ? '—' : monies.map((money) => moneyText(locale, money)).join(' · ');
}

/** A day `YYYY-MM-DD` as the reader's language writes it. */
export function dayText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A person's name as the money rows name them, or the words for someone the reader does not see. */
export function personText(
  t: Translate,
  names: ReadonlyMap<string, MoneyPerson>,
  person: string | null,
): string {
  if (person === null) return '—';
  const known = names.get(person);
  return known === undefined
    ? t('finance.person.unknown')
    : `${known.givenName} ${known.familyName}`;
}

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<FinanceErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'finance.refused.not_found',
  invalid: 'finance.refused.invalid',
  stale: 'finance.refused.stale',
  taken: 'finance.refused.taken',
  archived: 'finance.refused.archived',
  over_budget: 'finance.refused.over_budget',
  under_budget: 'finance.refused.under_budget',
  currency_fixed: 'finance.refused.currency_fixed',
  not_leader: 'finance.refused.not_leader',
  self: 'finance.refused.self',
  not_yours: 'finance.refused.not_yours',
  done: 'finance.refused.done',
  state: 'finance.refused.state',
  category: 'finance.refused.category',
  correction: 'finance.refused.correction',
  future: 'finance.refused.future',
  full: 'finance.refused.full',
  pending: 'finance.refused.pending',
  locked: 'finance.refused.locked',
  closed: 'finance.refused.closed',
  waiting: 'finance.refused.waiting',
  form: 'finance.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: FinanceErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  amount: 'finance.field.amount',
  currency: 'finance.field.currency',
  spentOn: 'finance.field.spentOn',
  category: 'finance.field.category',
  merchant: 'finance.field.merchant',
  document: 'finance.field.document',
  paidFrom: 'finance.field.paidFrom',
  note: 'finance.field.note',
  answer: 'finance.field.answer',
  team: 'finance.field.team',
  leader: 'finance.field.leader',
  handedOn: 'finance.field.handedOn',
  total: 'finance.field.total',
  reason: 'finance.field.reason',
  nameEn: 'finance.field.nameEn',
  nameRo: 'finance.field.nameRo',
  nameEs: 'finance.field.nameEs',
  // docs/slices/P3-03.md: the rate form.
  day: 'finance.rates.field.day',
  rate: 'finance.rates.field.rate',
  photo: 'finance.field.photo',
  code: 'finance.field.code',
};

/** The fields of a refusal in words, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return fields
    .map((field) => FIELDS[field])
    .filter((key): key is MessageKey => key !== undefined)
    .map((key) => t(key))
    .join(', ');
}

/** The sentence under a field at fault, for the fields that have one. */
const FAULTS: Readonly<Record<string, MessageKey>> = {
  amount: 'finance.fault.amount',
  currency: 'finance.fault.currency',
  spentOn: 'finance.fault.spentOn',
  category: 'finance.fault.category',
  merchant: 'finance.fault.merchant',
  document: 'finance.fault.document',
  paidFrom: 'finance.fault.paidFrom',
  note: 'finance.fault.note',
  answer: 'finance.fault.answer',
  leader: 'finance.fault.leader',
  handedOn: 'finance.fault.handedOn',
  total: 'finance.fault.amount',
  reason: 'finance.fault.reason',
  nameEn: 'finance.fault.name',
  nameRo: 'finance.fault.name',
  nameEs: 'finance.fault.name',
};

/** The fault of `field` when the refusal names it; nothing otherwise. */
export function faultText(
  t: Translate,
  faults: ReadonlySet<string>,
  field: string,
): string | undefined {
  const key = FAULTS[field];
  return faults.has(field) && key !== undefined ? t(key) : undefined;
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  'budget.set': 'finance.done.budget',
  'line.set': 'finance.done.line',
  'allocation.set': 'finance.done.allocation',
  'advance.record': 'finance.done.advance',
  'advance.void': 'finance.done.void',
  'advance.confirm': 'finance.done.confirm',
  'category.add': 'finance.done.categoryAdd',
  'category.change': 'finance.done.categoryChange',
  'category.hide': 'finance.done.hide',
  'category.show': 'finance.done.show',
  'expense.draft': 'finance.done.draft',
  'expense.submit': 'finance.done.submit',
  'expense.revise': 'finance.done.revise',
  'expense.answer': 'finance.done.answer',
  'expense.correct': 'finance.done.correct',
  'rate.enter': 'finance.done.rateEnter',
  'rate.correct': 'finance.done.rateCorrect',
  'receipt.capture': 'finance.done.capture',
  'receipt.add': 'finance.done.photo',
  // docs/slices/P3-04.md: a decision of the review queue, a move of a reconciliation, a season's close.
  'review.accepted': 'finance.done.reviewAccepted',
  'review.queried': 'finance.done.reviewQueried',
  'review.rejected': 'finance.done.reviewRejected',
  'reconcile.confirm': 'finance.done.reconcileConfirm',
  'reconcile.review': 'finance.done.reconcileReview',
  'reconcile.return': 'finance.done.reconcileReturn',
  'reconcile.close': 'finance.done.reconcileClose',
  'season.close': 'finance.done.seasonClose',
  // docs/slices/P4-09.md: a pack of the season's photographs asked.
  'pack.asked': 'finance.done.packAsked',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}

/** The line of `?error=receipt.<code>` an endpoint of receipts leads back with (docs/slices/P3-02.md). */
const RECEIPT_ERRORS: Readonly<Record<string, MessageKey>> = {
  type: 'finance.receipt.error.type',
  empty: 'finance.receipt.error.empty',
  code: 'finance.receipt.error.code',
  place: 'finance.receipt.error.place',
  failed: 'finance.receipt.error.failed',
};

/** The line of `?error=`, a refusal of the rules by its code; nothing for a value that names none. */
export function receiptErrorText(t: Translate, value: string | null): string | undefined {
  if (!value?.startsWith('receipt.')) return undefined;
  const code = value.slice('receipt.'.length);
  if (Object.hasOwn(RECEIPT_ERRORS, code)) {
    const key = RECEIPT_ERRORS[code];
    return key === undefined ? undefined : t(key);
  }
  return isRefusalCode(code) ? refusalText(t, code) : undefined;
}

/** Whether `code` is the code of a refusal of the rules. */
function isRefusalCode(code: string): code is FinanceErrorCode {
  return Object.hasOwn(REFUSALS, code) && code !== 'form' && code !== 'failed';
}

const SOURCES: Readonly<Record<FillSource, MessageKey>> = {
  code: 'finance.source.code',
  remembered: 'finance.source.remembered',
  reader: 'finance.source.reader',
};

/** Where a field of the form was filled from, in words; the reader's unsure fields say to check them. */
export function sourceText(t: Translate, source: FillSource, unsure: boolean): string {
  return unsure ? t('finance.source.unsure') : t(SOURCES[source]);
}

/** The values a capture fills in the form of a new expense, and the hint of each filled field. */
export function captureForm(
  t: Translate,
  fill: CaptureFill,
): { values: Record<string, string>; notes: Record<string, string> } {
  const values: Record<string, string> = {};
  const notes: Record<string, string> = {};
  for (const filled of fill.fields) {
    values[filled.field] = filled.value;
    notes[filled.field] = sourceText(t, filled.source, filled.unsure);
  }
  return { values, notes };
}
