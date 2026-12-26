/**
 * What a script adds to the sheet of an opening (./OpenTeams.astro): the sheet the server drew open lies over everything
 * and shuts by a press beside it, as its button opens it; Enter in a field leaves it as it is; and its foot says the day
 * and the hour that are chosen. The day is written as it was picked, in no zone: it is the season's own, and the
 * browser's clock has no part in it.
 */
import type { Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

/**
 * "10 July" of `2027-07-10`, in the language of the page, with its year when that is not `year`, the season's now;
 * nothing for a field that is empty.
 */
export function dayWords(day: string, locale: Locale, year: string): string | undefined {
  const at = new Date(`${day}T00:00:00Z`);
  if (day === '' || Number.isNaN(at.getTime())) return undefined;
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    ...(day.startsWith(`${year}-`) ? {} : { year: 'numeric' as const }),
    timeZone: 'UTC',
  }).format(at);
}

export function startOpening(document: Document): void {
  const drawn = document.querySelector<HTMLDialogElement>('dialog.tm-open[open]');
  if (drawn !== null) {
    drawn.removeAttribute('open');
    drawn.popover = 'auto';
    drawn.showPopover();
  }

  const form = document.querySelector<HTMLFormElement>('[data-open-teams]');
  form?.addEventListener('submit', (event) => {
    if (event.submitter?.getAttribute('formmethod') === 'dialog') event.preventDefault();
  });
  if (!form) return;
  // One for whoever is told at the hour, and one for them without the leaders, who may be told before.
  const told = [...form.querySelectorAll<HTMLElement>('[data-open-told]')].map((line) => ({
    line,
    without: line.textContent,
  }));
  // The server writes one of its three languages there.
  const locale = document.documentElement.lang as Locale;
  const field = (name: string): string =>
    form.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value ?? '';
  const say = (): void => {
    const day = dayWords(field('day'), locale, form.dataset['year'] ?? '');
    const time = field('hour');
    for (const { line, without } of told) {
      line.textContent =
        day === undefined || time === ''
          ? without
          : (line.dataset['text'] ?? without).replace('[day]', day).replace('[time]', time);
    }
  };
  form.addEventListener('input', say);
  say();
}
