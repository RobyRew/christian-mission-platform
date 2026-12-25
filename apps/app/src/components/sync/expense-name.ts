/**
 * The name a new expense has while it waits on a device: the shop and the amount as they were typed ("Example Market,
 * 312 MDL"), the name its receipt has (docs/slices/P1-22.md, step 2, parcel 2H). The page that draws the form knows its
 * team alone, which stays the name where no script runs (./words.ts, `expenseLabel`).
 */
/** The name of an expense by its fields; nothing while neither the shop nor an amount is typed. */
export function expenseName(form: FormData): string | undefined {
  const typed = (field: string): string => {
    const value = form.get(field);
    return typeof value === 'string' ? value.trim() : '';
  };
  const amount = typed('amount');
  // One word to the end of a line: a space that does not break.
  const sum = amount === '' ? '' : `${amount}\u00a0${typed('currency')}`.trim();
  const name = [typed('merchant'), sum].filter((each) => each !== '').join(', ');
  return name === '' ? undefined : name;
}

/** Writes the name into `line`, the hidden field of the form that names the write, as the form is sent. */
export function nameOnSend(line: HTMLInputElement): void {
  const { form, value: team } = line;
  form?.addEventListener('submit', () => {
    line.value = expenseName(new FormData(form)) ?? team;
  });
}
