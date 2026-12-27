/**
 * The words of the money pages (docs/slices/P3-01.md): a state, a document type, a way of paying, an event,
 * an amount, a day, a person, a refusal and the line after an action, each a message key of
 * `@platform/i18n` or a format of `Intl` in the reader's language.
 */
import { siteDateLocale } from '@platform/content/dates';
import { type Category, categoryName } from '@platform/season/finance/categories';
import type { FinanceErrorCode } from '@platform/season/finance/errors';
import type {
  ExpenseDocument,
  ExpenseEventKind,
  ExpenseState,
  PaidFrom,
} from '@platform/season/finance/expenses';
import { MINOR_DIGITS, type Money, type MoneyPerson } from '@platform/season/finance/money';
import type { CaptureFill } from '@platform/season/finance/receipts';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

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

/** An amount in a line of words: "$12,400", and its cents only when it has some. */
export function moneyShort(locale: Locale, money: Money): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: money.currency,
    minimumFractionDigits: money.amountMinor % 10 ** MINOR_DIGITS === 0 ? 0 : MINOR_DIGITS,
    maximumFractionDigits: MINOR_DIGITS,
  }).format(money.amountMinor / 10 ** MINOR_DIGITS);
}

/** The class of the large number of Money for a sum too long for its full size on a phone (money.css). */
export function bigSize(locale: Locale, money: Money): string | undefined {
  const { length } = moneyShort(locale, money);
  return length > 14 ? 'mo-big--longest' : length > 10 ? 'mo-big--long' : undefined;
}

/**
 * An amount in large type. With the text at twice its size it is wider than a phone, so it may take a second
 * line between its currency and its figure, and nowhere else: a minus sign stays with what it belongs to.
 */
export function moneyLarge(locale: Locale, money: Money): string {
  return moneyText(locale, money).replace('\u00a0', ' ').replace('-', '-\u2060');
}

/**
 * An amount as a form holds it, `1250.5` or `-20.00`, with the decimal mark of the reader's language: the
 * pages write `1.250,50` in Romanian and in Spanish. Anything else is left as it was typed.
 */
export function amountField(locale: Locale, written: string): string {
  return locale !== 'en' && /^-?\d+\.\d{1,2}$/.test(written) ? written.replace('.', ',') : written;
}

/** Several facts on one line. A dot stays with the fact before it, so that a line never starts with one. */
export function factsText(facts: readonly (string | undefined)[]): string {
  return facts.filter((fact) => fact !== undefined).join('\u00a0· ');
}

/**
 * What an expense is called: its shop, or its category when nobody gave a shop, as a photograph sent at a
 * till seldom has one and several of a day would otherwise all read "Expense".
 */
export function expenseName(
  t: Translate,
  locale: Locale,
  categories: readonly Category[],
  expense: { merchant: string | null; category: string },
): string {
  if (expense.merchant !== null) return expense.merchant;
  const category = categories.find((each) => each.id === expense.category);
  return category === undefined ? t('finance.expense.noMerchant') : categoryName(category, locale);
}

/** Several amounts, one per currency, on one line; a dash for none. */
export function moniesText(locale: Locale, monies: readonly Money[]): string {
  return monies.length === 0 ? '—' : monies.map((money) => moneyText(locale, money)).join(' · ');
}

/** A day `YYYY-MM-DD` as the reader's language writes it. */
export function dayText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The day it is in the organisation's time zone, and the day before it, as a form posts them. */
export function daysNow(now: Date = new Date()): { today: string; yesterday: string } {
  const today = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(now);
  const before = new Date(`${today}T12:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  return { today, yesterday: before.toISOString().slice(0, 10) };
}

/** A day in a list: the day and the month, and the year only when it is not this one. */
export function dayShort(locale: Locale, day: string, now: Date = new Date()): string {
  if (day.slice(0, 4) !== String(now.getUTCFullYear())) return dayText(locale, day);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day that heads a group of a list, in whole words: "2 December". */
export function dayHeading(locale: Locale, day: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === String(now.getUTCFullYear()) ? {} : { year: 'numeric' }),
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
  untold: 'finance.refused.untold',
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
  // The sheet that closes a team (0097).
  receivedBy: 'finance.field.receivedBy',
  receivedOn: 'finance.field.receivedOn',
};

/** The fields of a refusal with their words, the unknown ones left out. */
export function fieldsNamed(
  t: Translate,
  fields: readonly string[],
): { field: string; words: string }[] {
  return fields.flatMap((field) => {
    const key = Object.hasOwn(FIELDS, field) ? FIELDS[field] : undefined;
    return key === undefined ? [] : [{ field, words: t(key) }];
  });
}

/** The fields of an expense's form that no one input holds, and the part of the form each is asked in. */
const PARTS: Readonly<Record<string, string>> = { currency: 'amount', spentOn: 'day' };

/** The id of what asks a field of the expense's form whose ids begin with `prefix` (ExpenseFields.astro). */
export function expenseFieldId(prefix: string, field: string): string {
  return `${prefix}-${Object.hasOwn(PARTS, field) ? (PARTS[field] ?? field) : field}`;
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
  receivedBy: 'finance.fault.receivedBy',
  receivedOn: 'finance.fault.receivedOn',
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
  'plan.set': 'finance.done.plan',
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

/** The decisions of a review as they name the expense decided on, which another one is drawn under. */
const DECIDED: Readonly<Record<string, MessageKey>> = {
  'review.accepted': 'finance.done.reviewAcceptedOf',
  'review.queried': 'finance.done.reviewQueriedOf',
  'review.rejected': 'finance.done.reviewRejectedOf',
};

/**
 * The line of `?done=`, or nothing for a value that names no action. A decision names the expense it was
 * about when the page read it (`expense`).
 */
export function doneText(t: Translate, value: string | null, expense?: string): string | undefined {
  if (value !== null && expense !== undefined && Object.hasOwn(DECIDED, value)) {
    const decided = DECIDED[value];
    if (decided !== undefined) return t(decided, { expense });
  }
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

/**
 * The values a capture fills in the form of a new expense, and how sure each filled field is: `read`, or
 * `unsure` for one the reading service was not certain of, which the form asks the person to check.
 */
export function captureForm(fill: CaptureFill): {
  values: Record<string, string>;
  notes: Record<string, 'read' | 'unsure'>;
} {
  const values: Record<string, string> = {};
  const notes: Record<string, 'read' | 'unsure'> = {};
  for (const filled of fill.fields) {
    values[filled.field] = filled.value;
    notes[filled.field] = filled.unsure ? 'unsure' : 'read';
  }
  return { values, notes };
}
