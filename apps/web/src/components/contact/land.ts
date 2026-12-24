/**
 * Where a post refused for its fields leaves the visitor (docs/slices/P1-09.md, decision 8 step 6), run in
 * the browser by the script of each form (ContactForm.astro, LocationForm.astro).
 *
 * The markup holds focus on the first field at fault (or on the group of its chips), which carries `autofocus`, and the summary of faults
 * first in the form: that is the reading without script. The browser scrolls a focused field to the middle
 * of the screen, which on a phone can leave the summary under the fixed bar or above the screen. This
 * moves focus without a scroll before the browser's own autofocus runs, which keeps that autofocus from
 * moving focus or scrolling afterwards, and then scrolls the summary to the top of the screen, below the bar
 * (the scroll padding of src/styles/site.css):
 *
 * - when the first field at fault is then still in view whole, focus is on that field, as the markup has it;
 * - otherwise, as with many faults on a phone, focus is on the summary's heading, which carries
 *   `tabindex="-1"` (ErrorSummary.astro), so a visitor starts from the list of faults and reaches each
 *   field by its link. Before this the field was scrolled to the foot of the screen, and the top of the
 *   summary went under the bar.
 *
 * A form without a summary is left as the browser drew it.
 */
export function landOnSummary(form: HTMLFormElement): void {
  const summary = form.querySelector<HTMLElement>('[data-error-summary]');
  const field = form.querySelector<HTMLElement>('[autofocus]:not([role="alert"])');
  if (!summary || !field) return;

  const padding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
  const top =
    summary.getBoundingClientRect().top + window.scrollY - (Number.isNaN(padding) ? 0 : padding);
  const bottom = field.getBoundingClientRect().bottom + window.scrollY;
  const heading = summary.querySelector<HTMLElement>('[data-error-summary-heading]');
  const target = bottom - top <= window.innerHeight || !heading ? field : heading;
  if (document.activeElement !== target) target.focus({ preventScroll: true });
  window.scrollTo({ top, behavior: 'instant' });
}
