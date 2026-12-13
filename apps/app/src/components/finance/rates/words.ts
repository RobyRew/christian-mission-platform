/**
 * The words of rates and conversions (docs/slices/P3-03.md): a rate as the reader's language writes a
 * number, where a rate came from, and the sentence under a field of the rate form at fault.
 */
import type { MessageKey, Translate } from '@platform/i18n';
import type { ConversionSource } from '@platform/season/finance/rates';

/** A rate (a decimal text with a point) with four to six decimals, as the reader's language writes it. */
export function rateText(locale: string, rate: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  }).format(Number(rate));
}

/**
 * The line of a conversion's rate, `rate` units of `to` per unit of `from`, read the way round whose number
 * is one or more (1 USD is worth 17.0388 MDL rather than 1 MDL is worth 0.0586895791 USD), to four decimals
 * at least and six at most. The stored rate keeps its ten decimals; this is how it is read.
 */
export function rateLineText(
  t: Translate,
  locale: string,
  line: { from: string; to: string; rate: string },
): string {
  const value = Number(line.rate);
  const turned = value > 0 && value < 1;
  const shown = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  }).format(turned ? 1 / value : value);
  return t('finance.conversion.rateLine', {
    from: turned ? line.to : line.from,
    rate: shown,
    to: turned ? line.from : line.to,
  });
}

const SOURCE_WORDS: Readonly<Record<ConversionSource, MessageKey>> = {
  bnm: 'finance.rates.source.bnm',
  entered: 'finance.rates.source.entered',
  same: 'finance.conversion.source.same',
  none: 'finance.conversion.source.none',
};

/** Where a rate or a conversion's rate came from, in words. */
export function sourceText(t: Translate, source: ConversionSource): string {
  return t(SOURCE_WORDS[source]);
}

const FAULTS: Readonly<Record<string, MessageKey>> = {
  day: 'finance.rates.fault.day',
  currency: 'finance.rates.fault.currency',
  rate: 'finance.rates.fault.rate',
  note: 'finance.rates.fault.note',
};

/** The sentence under a field of the rate form at fault, when the refusal names it. */
export function rateFaultText(
  t: Translate,
  faults: ReadonlySet<string>,
  field: string,
): string | undefined {
  const key = FAULTS[field];
  return faults.has(field) && key !== undefined ? t(key) : undefined;
}
