/**
 * The field over the teams people are moved to (MoveTo.astro): what is typed leaves the teams whose name or place holds
 * it, without its accents, and Enter presses the one that is left. The teams are on the page already, so nothing is
 * asked of the server; without this script the field is not drawn and every team stands there.
 */

/** Text as it is looked for: without case, accents and spaces at its ends. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase()
    .trim();
}

/** Whether every word that was typed begins a word of `name`. */
export function fits(name: string, typed: string): boolean {
  const words = plain(name).split(/\s+/);
  return plain(typed)
    .split(/\s+/)
    .every((part) => words.some((word) => word.startsWith(part)));
}

function hold(root: HTMLElement): void {
  const field = root.querySelector<HTMLElement>('[data-find-field]');
  const input = field?.querySelector('input');
  const none = root.querySelector<HTMLElement>('[data-find-none]');
  if (field === null || input === null || input === undefined || none === null) return;
  field.hidden = false;
  const rows = [...root.querySelectorAll<HTMLElement>('[data-find]')];
  const shown = (): HTMLElement[] => rows.filter((row) => !row.hidden);
  const look = (): void => {
    for (const row of rows) row.hidden = !fits(row.dataset['find'] ?? '', input.value);
    none.hidden = shown().length > 0;
  };
  input.addEventListener('input', look);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const [only, ...others] = shown();
    if (input.value.trim() === '' || only === undefined || others.length > 0) return;
    only.querySelector<HTMLButtonElement>('button:not(:disabled)')?.click();
  });
}

export function startFindTeam(document: Document): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-find-team]')) hold(root);
}
