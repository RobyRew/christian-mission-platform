/**
 * The teams that people of the list can be moved to (docs/slices/P1-23.md, section 8), drawn by
 * components/teams/MoveTo.astro. The list and the teams are built apart, so what the one hands to the other is written
 * down here, and the list draws "Move to", the handles and the teams beside it only where that file is there.
 *
 * It is given the season, how many are ticked, and the form that holds them: each ticked person is posted by that form
 * as `item=<application>:<version>`, repeated, 1 to 50. A team is a button of that form
 * (../panel/Target.astro), with the address it posts to on the button itself (`formaction`), since the form's own
 * address is the change of a status. The panel around it, its place and the sheet of a phone are the list's
 * (MovePanel.astro).
 */
import type { AstroComponentFactory } from 'astro/runtime/server/index.js';
import type { Locale } from '@platform/i18n';

export interface MoveToProps {
  locale: Locale;
  /** The season whose teams are drawn. */
  season: string;
  /** The id of the form that holds the ticked people. */
  form: string;
  /** How many the page was drawn with ticked. */
  count: number;
  /** The list a move leads back to. */
  back: string;
}

const found = import.meta.glob<{ default: AstroComponentFactory }>('../teams/MoveTo.astro', {
  eager: true,
});

export const MoveTo: ((props: MoveToProps) => unknown) | undefined = Object.values(found)[0]
  ?.default as ((props: MoveToProps) => unknown) | undefined;
