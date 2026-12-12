/**
 * The classes the parts of a step share, written with the theme's names alone (docs/plan/05-design.md §2).
 * Tailwind reads them here: this directory is one of the sources of src/styles/site.css.
 */

/** A text field, a list and a text area. */
export const CONTROL = 'rw-field min-h-target w-full';

/** A field: its label, its purpose, its control and its message, one under the other. */
export const FIELD = 'flex min-w-0 flex-col gap-2';

/** The label of a field and the legend of a list of choices. */
export const LABEL = 'text-body font-semibold text-ink';

/** A group of fields about one person or one matter, and its heading. */
export const GROUP = 'flex min-w-0 flex-col gap-6';
export const LEGEND = 'mb-4 text-heading text-ink';

/** The purpose under a label, and any other line that explains. */
export const QUIET = 'text-small text-ink-2';

/** The message of a fault, under its field. */
export const FAULT = 'text-small text-danger';

/** A box or a radio button with its words, the whole line being the target. */
export const CHOICE = 'flex min-h-target cursor-pointer items-center gap-3 text-body text-ink';

/** A link that stands on its own line, as tall as a target. */
export const LINK =
  'inline-flex min-h-target max-w-full items-center text-ink underline wrap-break-word';

/** A sentence set apart from the form. */
export const NOTICE = 'rounded-card bg-ground-2 p-4 text-body text-ink outline-none';
