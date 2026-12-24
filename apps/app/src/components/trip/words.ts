/**
 * The words of the pages of travel, contributions and the T-shirt order (docs/slices/P2-04.md): a state, a
 * way of travelling, an amount, a day, a size, a refusal and the line after an action, each a message key of
 * `@platform/i18n` or a format of `Intl` in the reader's language.
 */
import type { ChildSize, TshirtFit, TshirtSize } from '@platform/apply/options';
import type { ContributionState, Money } from '@platform/apply/trip/contributions';
import type { TripErrorCode } from '@platform/apply/trip/errors';
import type { Meeting, Transport } from '@platform/apply/trip/travel';
import { siteDateLocale } from '@platform/content/dates';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

const STATE_WORDS: Readonly<Record<ContributionState, MessageKey>> = {
  pending: 'trip.state.pending',
  paid: 'trip.state.paid',
  scholarship: 'trip.state.scholarship',
  waived: 'trip.state.waived',
};

/** A contribution's state in words. */
export function stateText(t: Translate, state: ContributionState): string {
  return t(STATE_WORDS[state]);
}

/** The tone of a state's badge: the word says the state, the tone only adds a dot. */
export function stateTone(state: ContributionState): 'warn' | 'ok' | 'info' | 'neutral' {
  switch (state) {
    case 'pending':
      return 'warn';
    case 'paid':
      return 'ok';
    case 'scholarship':
      return 'info';
    case 'waived':
      return 'neutral';
  }
}

const TRANSPORT_WORDS: Readonly<Record<Transport, MessageKey>> = {
  plane: 'trip.transport.plane',
  train: 'trip.transport.train',
  bus: 'trip.transport.bus',
  car: 'trip.transport.car',
  other: 'trip.transport.other',
};

export function transportText(t: Translate, value: Transport): string {
  return t(TRANSPORT_WORDS[value]);
}

/** What the field of a journey's details asks for, by the way one travels. */
export const DETAILS_WORDS: Readonly<Record<Transport, MessageKey>> = {
  plane: 'trip.form.details.plane',
  train: 'trip.form.details.train',
  bus: 'trip.form.details.bus',
  car: 'trip.form.details.car',
  other: 'trip.form.details.other',
};

const MEETING_WORDS: Readonly<Record<Meeting, MessageKey>> = {
  own_way: 'trip.meeting.own_way',
  pickup: 'trip.meeting.pickup',
  with_someone: 'trip.meeting.with_someone',
};

export function meetingText(t: Translate, value: Meeting): string {
  return t(MEETING_WORDS[value]);
}

/** An amount in minor units written as the currency is written in the reader's language. */
export function moneyText(locale: Locale, money: Money): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(money.amountMinor / 10 ** digits);
}

/** An amount as a row's own name: "500 RON", the fraction only when it has one. */
export function plainMoneyText(locale: Locale, money: Money): string {
  const digits =
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: money.currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const whole = money.amountMinor % 10 ** digits === 0;
  const amount = new Intl.NumberFormat(locale, {
    minimumFractionDigits: whole ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(money.amountMinor / 10 ** digits);
  return `${amount} ${money.currency}`;
}

/** An amount in minor units as a person types it back into the form: units, a point, the fraction. */
export function amountInput(money: Money): string {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency: money.currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  if (digits === 0) return String(money.amountMinor);
  const units = Math.floor(money.amountMinor / 10 ** digits);
  const fraction = String(money.amountMinor % 10 ** digits).padStart(digits, '0');
  return /^0+$/.test(fraction) ? String(units) : `${String(units)}.${fraction}`;
}

/** A day `YYYY-MM-DD` as the reader's language writes it, short, with its weekday. */
export function shortDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day as a chip or a sentence holds it, without a full stop or a comma of its own: "Sun 1 Aug". */
export function plainDay(day: string, locale: Locale): string {
  return shortDay(day, locale).replace(/[.,]/g, '');
}

/** The day `days` after (or before) the day `YYYY-MM-DD`. */
export function dayBeside(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** A day and an hour, either part of which may be missing: `Mon, 6 Jul · 14:30`. */
export function whenText(day: string, hour: string | null, locale: Locale): string {
  return hour === null ? shortDay(day, locale) : `${shortDay(day, locale)} · ${hour}`;
}

/** An adult or a child size in words, as the application's options name them. */
export function sizeText(t: Translate, size: TshirtSize | ChildSize): string {
  return size.includes('-')
    ? t(`apply.option.childSizes.${size as ChildSize}`)
    : t(`apply.option.tshirtSizes.${size as TshirtSize}`);
}

/** A cut in words. */
export function fitText(t: Translate, fit: TshirtFit): string {
  return t(`apply.option.tshirtFits.${fit}`);
}

/** The T-shirt a person asked for, as one line: "Size M · Straight cut"; nothing for one without a size. */
export function shirtText(
  t: Translate,
  shirt: { size: TshirtSize | null; fit: TshirtFit | null },
): string | undefined {
  if (shirt.size === null) return undefined;
  const size = sizeText(t, shirt.size);
  return shirt.fit === null ? size : `${size} · ${fitText(t, shirt.fit)}`;
}

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<TripErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'trip.refused.not_found',
  invalid: 'trip.refused.invalid',
  stale: 'trip.refused.stale',
  not_accepted: 'trip.refused.not_accepted',
  closed: 'trip.refused.closed',
  self: 'trip.refused.self',
  archived: 'trip.refused.archived',
  form: 'trip.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: TripErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  arrivalOn: 'trip.field.arrivalOn',
  arrivalTime: 'trip.field.arrivalTime',
  arrivalPlace: 'trip.field.arrivalPlace',
  departureOn: 'trip.field.departureOn',
  departureTime: 'trip.field.departureTime',
  departurePlace: 'trip.field.departurePlace',
  transport: 'trip.field.transport',
  meeting: 'trip.field.meeting',
  details: 'trip.field.details',
  special: 'trip.field.special',
  state: 'trip.field.state',
  amount: 'trip.field.amount',
  currency: 'trip.field.currency',
};

/** The fields of a refusal in words, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return fields
    .map((field) => FIELDS[field])
    .filter((key): key is MessageKey => key !== undefined)
    .map((key) => t(key))
    .join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  'contribution.set': 'trip.done.contribution',
  'travel.save': 'trip.done.travel',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}
