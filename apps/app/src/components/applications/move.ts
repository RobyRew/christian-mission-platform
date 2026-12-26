/**
 * The script of the teams beside the list of people (MovePanel.astro). Everything it does has a way without it: the
 * button of the bar opens the teams as a sheet, and the press of a handle opens the list with that one ticked.
 *
 * - The heading says how many are ticked, as the bar does.
 * - "Move to", and its key M (../panel/pick-bar.ts), put the focus in the teams where they stand beside the list; on a
 *   narrower screen the button opens the sheet, as it does by itself.
 * - The press of a handle ticks that person alone, and does the same.
 * - The cross unticks all where the teams stand beside the list, and closes the sheet where they are one.
 */
import { counted, type Forms, wordsOn } from '../panel/said.ts';

const BOX = '[data-pick-row] input[type="checkbox"]';

/** Whether the teams stand in the page and are no sheet over it. */
function standsBeside(panel: HTMLElement): boolean {
  return getComputedStyle(panel).position !== 'fixed' && panel.getClientRects().length > 0;
}

/** The first thing to use in the teams: the field that finds one, else the first team that takes somebody. */
function firstIn(panel: HTMLElement): HTMLElement | null {
  return panel.querySelector<HTMLElement>(
    'input:not([type="hidden"], :disabled), button:not(:disabled, [hidden], .pn-hidden)',
  );
}

export function startMove(document: Document): void {
  const panel = document.querySelector<HTMLElement>('#ap-move');
  const open = document.querySelector<HTMLButtonElement>('[data-ap-move-open]');
  const list = panel?.closest<HTMLElement>('[data-pick]');
  if (panel === null || open === null || list === null || list === undefined) return;

  const title = panel.querySelector<HTMLElement>('#ap-move-title');
  const says = wordsOn(panel) as { title: Forms };
  const boxes = (): HTMLInputElement[] => [...list.querySelectorAll<HTMLInputElement>(BOX)];
  list.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || !event.target.matches(BOX)) return;
    const number = boxes().filter((box) => box.checked).length;
    if (title !== null && number > 0) {
      title.textContent = counted(says.title, number, document.documentElement.lang);
    }
  });

  open.addEventListener('click', (event) => {
    if (!standsBeside(panel)) return;
    event.preventDefault();
    firstIn(panel)?.focus();
  });

  panel.querySelector('[data-ap-move-close]')?.addEventListener('click', (event) => {
    event.preventDefault();
    if (standsBeside(panel)) list.querySelector<HTMLElement>('[data-pick-clear]')?.click();
    else panel.hidePopover();
  });

  list.addEventListener('click', (event) => {
    const handle =
      event.target instanceof Element ? event.target.closest('[data-drag-handle]') : null;
    const own = handle
      ?.closest('[data-pick-row]')
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (own === null || own === undefined) return;
    event.preventDefault();
    for (const box of boxes()) {
      if (box.checked === (box === own)) continue;
      box.checked = box === own;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    open.click();
  });
}
