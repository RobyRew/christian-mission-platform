/**
 * The script that says how much the ticked rows come to (docs/slices/P1-22.md, 3.6), beside how many there are in the
 * bar under the list (../../panel/PickBar.astro). Sums of several currencies stand side by side and are never added.
 * Without it the bar says how many alone.
 */

/** An amount of a row, in the minor units of its currency. */
interface Amount {
  minor: number;
  currency: string;
}

/** "1,000 RON and 120 EUR", as components/trip/words.ts writes one: the fraction only when it has one. */
export function sumText(locale: string, amounts: readonly Amount[]): string {
  const sums = new Map<string, number>();
  for (const { currency, minor } of amounts) sums.set(currency, (sums.get(currency) ?? 0) + minor);
  const texts = [...sums]
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([currency, minor]) => {
      const digits =
        new Intl.NumberFormat(locale, { style: 'currency', currency }).resolvedOptions()
          .maximumFractionDigits ?? 2;
      const amount = new Intl.NumberFormat(locale, {
        minimumFractionDigits: minor % 10 ** digits === 0 ? 0 : digits,
        maximumFractionDigits: digits,
      }).format(minor / 10 ** digits);
      return `${amount} ${currency}`;
    });
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(texts);
}

export function startSum(document: Document): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-co-sum]')) {
    const said = root.querySelector<HTMLElement>('[data-co-ticked]');
    if (said === null) continue;
    const show = (): void => {
      const amounts = [...root.querySelectorAll('[data-pick-row]:has(input:checked) [data-amount]')]
        .filter((each) => each instanceof HTMLElement)
        .map(({ dataset }) => ({
          minor: Number(dataset['amount']),
          currency: dataset['currency'] ?? '',
        }));
      said.textContent = sumText(root.dataset['coSum'] ?? 'en', amounts);
    };
    root.addEventListener('change', show);
    show();
  }
}
