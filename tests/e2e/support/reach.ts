import type { Page } from '@playwright/test';

/** The least height of what a finger presses (docs/slices/P1-22.md, 3.15), less the part of a pixel a page rounds off. */
const LEAST = 43;

/**
 * What stands in the page's own part and is pressed, and is lower than 44 points: its words and the height a finger has,
 * measured on the screen, so that a link whose room another one covers is named as well. A link inside a sentence is
 * read with the sentence and is let be, as the design has it.
 */
export async function lowTargets(page: Page): Promise<string[]> {
  return page.evaluate((least) => {
    const inSentence = (link: Element): boolean => {
      const beside = [...(link.parentElement?.childNodes ?? [])];
      return (
        getComputedStyle(link).display === 'inline' &&
        beside.some(
          (node) => node.nodeType === Node.TEXT_NODE && /\p{L}/u.test(node.textContent ?? ''),
        )
      );
    };
    const low: string[] = [];
    for (const part of document.querySelectorAll<HTMLElement>(
      'main :is(a[href], button, summary, select, textarea, input:not([type="hidden"]))',
    )) {
      // A tick, a choice and a file are pressed on their label.
      if (part.matches('input:is([type="checkbox"], [type="radio"], [type="file"])')) continue;
      if (!part.checkVisibility({ visibilityProperty: true }) || part.matches(':disabled'))
        continue;
      if (getComputedStyle(part).clipPath !== 'none' || inSentence(part)) continue;
      part.scrollIntoView({ block: 'center', behavior: 'instant' });
      const [box] = part.getClientRects();
      if (box === undefined) continue;
      const x = box.left + Math.min(box.width / 2, 40);
      const middle = box.top + box.height / 2;
      const hit = (y: number): boolean => part.contains(document.elementFromPoint(x, y));
      if (!hit(middle)) continue;
      let high = 1;
      for (const way of [-1, 1])
        for (let step = 1; step < 60 && hit(middle + way * step); step += 1) high += 1;
      if (high < least)
        low.push(`${part.textContent.trim().replace(/\s+/g, ' ')}: ${String(high)}`);
    }
    window.scrollTo(0, 0);
    return low;
  }, LEAST);
}
