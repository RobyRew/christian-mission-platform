/**
 * Counts on while the sums of the plan are typed (PlanForm.astro): what is not given to a team yet, in the large number
 * and its words, and what is left of each sum. It changes nothing else: the form is sent and judged as it is without it.
 * A field that holds no amount counts as nothing in the large number, and nothing is said to be left of it.
 */

/** The hundredths a person typed, with a point or a comma for the decimals; undefined for what is no amount. */
export function hundredths(written: string): number | undefined {
  const text = written.trim();
  if (text === '') return 0;
  const grouped = /^\d{1,3}(?:(?:\.\d{3})+,|(?:,\d{3})+\.)\d{1,2}$/.test(text);
  const plain = grouped
    ? text.replaceAll(text.lastIndexOf(',') > text.lastIndexOf('.') ? '.' : ',', '')
    : text;
  const match = /^(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(plain);
  if (match === null) return undefined;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export function countPlan(): void {
  const form = document.querySelector<HTMLFormElement>('form[data-plan]');
  if (form === null) return;
  const rest = form.querySelector<HTMLElement>('[data-plan-rest]');
  const words = form.querySelector<HTMLElement>('[data-plan-words]');
  const total = form.querySelector<HTMLInputElement>('[data-plan-total]');
  if (rest === null || words === null || total === null) return;
  const sums = [...form.querySelectorAll<HTMLInputElement>('[data-plan-sum]')];
  /** The sums that are not typed here: what a closed team keeps. */
  const kept = Number(form.dataset['kept'] ?? '0');
  const currency = form.elements.namedItem('currency');
  const written = (minor: number): string =>
    new Intl.NumberFormat(document.documentElement.lang, {
      style: 'currency',
      currency:
        currency instanceof HTMLInputElement || currency instanceof HTMLSelectElement
          ? currency.value
          : 'USD',
      minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    }).format(minor / 100);
  /** "Left" of each row with a field: the cell holds what is spent, in hundredths. */
  const rows = [...form.querySelectorAll<HTMLElement>('[data-plan-spent]')].flatMap((cell) => {
    const field = cell.closest('tr')?.querySelector<HTMLInputElement>('input[type="text"]') ?? null;
    const left = cell.querySelector('b');
    return field === null || left === null
      ? []
      : [{ field, left, spent: Number(cell.dataset['planSpent']) }];
  });
  const count = (): void => {
    for (const { field, left, spent } of rows) {
      const planned = field.value.trim() === '' ? undefined : hundredths(field.value);
      left.textContent = planned === undefined ? '—' : written(planned - spent);
    }
    const whole = hundredths(total.value);
    if (whole === undefined) return;
    const unshared = whole - sums.reduce((sum, { value }) => sum + (hundredths(value) ?? 0), kept);
    rest.textContent = written(Math.abs(unshared));
    words.textContent = (unshared < 0 ? rest.dataset['over'] : rest.dataset['under']) ?? '';
  };
  form.addEventListener('input', count);
}
