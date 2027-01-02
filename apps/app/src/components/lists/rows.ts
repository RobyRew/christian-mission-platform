/**
 * The script of the rows of a list (Row.astro, Edit.astro). Without it a row opens and is saved all the same.
 *
 * - Its Undo leaves the focus in the first field of the row, since the bar it stood in goes away.
 * - A row whose changes were not saved keeps them when it is closed, and says so (lists.css reads the bar).
 * - An address that names a row (`#place-…`), or the fields of a new one, opens it: a browser moves to a closed `details`
 *   and leaves it closed.
 */

/** Holds the rows of the page, once. */
export function holdRows(root: Document): void {
  if (root.documentElement.dataset['rowsHeld'] !== undefined) return;
  root.documentElement.dataset['rowsHeld'] = '';
  for (const form of root.querySelectorAll<HTMLFormElement>('form[data-row-form]')) {
    form.addEventListener('season:undone', () => {
      queueMicrotask(() => {
        form
          .querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea')
          ?.focus({ preventScroll: true });
      });
    });
  }
  const named = root.defaultView?.location.hash.slice(1) ?? '';
  const row = named === '' ? null : root.getElementById(named);
  if (row instanceof HTMLDetailsElement && row.matches('.ls-row, .ls-add')) row.open = true;
}
