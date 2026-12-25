/** Whether the keys of one letter are on, as the frame says it on the root element (layouts/One.astro). */
export function singleKeys(document: Document): boolean {
  return document.documentElement.dataset['keys'] !== 'off';
}

/**
 * When a letter typed on a page is a key of the page (docs/slices/P1-23.md, section 8: X ticks, M opens "Move to"): not
 * inside a field, where it is a letter; not with a key held that means something to the browser; and not over a sheet
 * that asks, which holds the page behind it. A letter or a sign is none either once the person turned them off in their
 * own settings (WCAG 2.1.4; components/you/keys.ts); Escape is no such key and stays.
 */
export function isPageKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  if (event.key.length === 1 && !singleKeys(document)) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const { target } = event;
  if (target instanceof HTMLElement) {
    if (target.isContentEditable) return false;
    // A box and a round choice take no letters.
    const field = target.closest('input, textarea, select');
    if (field !== null && !field.matches('input:is([type="checkbox"], [type="radio"])')) {
      return false;
    }
  }
  return document.querySelector('dialog:modal, [popover]:popover-open') === null;
}
