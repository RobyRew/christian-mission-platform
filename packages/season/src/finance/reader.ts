/**
 * What a reading service proposes for a photographed receipt (docs/slices/P3-02.md; docs/plan/07-finance.md
 * §3): merchant, day, total, currency and tax where legible, each with a confidence. The setting
 * `RECEIPT_READER` names the service, `none` when it is not set: nothing is asked and nothing proposed. The
 * services and the call are reader-service.ts, which only the worker imports; here is what the pages and the
 * database keep of an answer.
 */
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

import { type Currency, isCurrency, MOST_MINOR } from './money.ts';

/** The readers this instance can be switched to. */
export const READER_NAMES = ['none', 'cloudflare'] as const;
export type ReaderName = (typeof READER_NAMES)[number];

/** One proposed field and how sure the reader is of it, from 0 to 1. */
export interface Proposed<T> {
  value: T;
  confidence: number;
}

/** What a reader proposes; a field it could not read is left out. */
export interface ReaderProposal {
  merchant?: Proposed<string>;
  /** `YYYY-MM-DD`. */
  spentOn?: Proposed<string>;
  /** In minor units, above zero. */
  amountMinor?: Proposed<number>;
  currency?: Proposed<Currency>;
  /** The tax the receipt states, in minor units. */
  taxMinor?: Proposed<number>;
}

/** A reader's answer: who read, what it answered as it came, and what it proposes. */
export interface ReaderAnswer {
  reader: ReaderName;
  /** What the service answered, as it is kept beside the proposal. */
  raw: unknown;
  proposal: ReaderProposal;
}

/** Below this confidence a proposed field is marked for the person to check (07 §3). */
export const LOW_CONFIDENCE = 0.8;

const settings = z.object({ RECEIPT_READER: z.enum(READER_NAMES).default('none') });

/** The reader `RECEIPT_READER` names; `none` when it is not set. Another value is a `SettingsError`. */
export function readerName(env: Environment): ReaderName {
  return readSettings(settings, env).RECEIPT_READER;
}

/** A confidence from 0 to 1, or nothing. */
function confidenceOf(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined;
}

function proposedOf<T>(
  value: unknown,
  accept: (raw: unknown) => raw is T,
): Proposed<T> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { value: raw, confidence } = value as { value?: unknown; confidence?: unknown };
  const sure = confidenceOf(confidence);
  return sure !== undefined && accept(raw) ? { value: raw, confidence: sure } : undefined;
}

const isMerchant = (raw: unknown): raw is string =>
  typeof raw === 'string' &&
  raw.trim() !== '' &&
  Array.from(raw).length <= 120 &&
  // eslint-disable-next-line no-control-regex -- control characters are what a merchant may not hold
  !/[\u0000-\u001f\u007f-\u009f]/.test(raw);
const isDay = (raw: unknown): raw is string =>
  typeof raw === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(raw);
const isMinor = (raw: unknown): raw is number =>
  typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 && raw <= MOST_MINOR;

/**
 * A proposal as a reader gave it or the database kept it, each field of the right kind with a confidence
 * kept and anything else left out: what a provider answers is never trusted to be of form.
 */
export function readProposal(value: unknown): ReaderProposal {
  if (typeof value !== 'object' || value === null) return {};
  const row = value as Record<string, unknown>;
  const proposal: ReaderProposal = {};
  const merchant = proposedOf(row['merchant'], isMerchant);
  if (merchant !== undefined) proposal.merchant = { ...merchant, value: merchant.value.trim() };
  const spentOn = proposedOf(row['spentOn'], isDay);
  if (spentOn !== undefined) proposal.spentOn = spentOn;
  const amountMinor = proposedOf(row['amountMinor'], isMinor);
  if (amountMinor !== undefined) proposal.amountMinor = amountMinor;
  const currency = proposedOf(row['currency'], isCurrency);
  if (currency !== undefined) proposal.currency = currency;
  const taxMinor = proposedOf(row['taxMinor'], isMinor);
  if (taxMinor !== undefined) proposal.taxMinor = taxMinor;
  return proposal;
}
