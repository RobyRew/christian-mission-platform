/**
 * Where a post refused for its fields leaves the visitor (docs/slices/P1-09.md, decision 8 step 6), run in
 * the browser by the script of each form (ContactForm.astro, LocationForm.astro).
 *
 * Focus is on the first field at fault, which carries `autofocus`. The browser scrolls a focused field to
 * the middle of the screen, which on a phone can leave the summary of faults under the sticky bar or above
 * the screen. This focuses the field without a scroll when the browser has not yet, which keeps the
 * browser's own autofocus from scrolling afterwards, and then scrolls:
 *
 * - the summary to the top of the screen, below the bar (the scroll padding of src/styles/site.css), when
 *   the focused field is then still in view whole;
 * - otherwise the focused field to the foot of the screen, with as much of the summary above it as fits.
 *
 * A form without a summary is left as the browser drew it.
 */
export function landOnSummary(form: HTMLFormElement): void {
  const summary = form.querySelector<HTMLElement>('[data-error-summary]');
  const field = form.querySelector<HTMLElement>('[autofocus]:is(input, select, textarea)');
  if (!summary || !field) return;
  if (document.activeElement !== field) field.focus({ preventScroll: true });

  const padding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
  const top =
    summary.getBoundingClientRect().top + window.scrollY - (Number.isNaN(padding) ? 0 : padding);
  const bottom = field.getBoundingClientRect().bottom + window.scrollY;
  if (bottom - top <= window.innerHeight) {
    window.scrollTo({ top, behavior: 'instant' });
  } else {
    field.scrollIntoView({ block: 'end', behavior: 'instant' });
  }
}
