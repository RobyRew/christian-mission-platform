/**
 * The quicker ways of the strip that adds a material (AddStrip.astro). "Add" at the end of the title opens the strip and
 * the browser's chooser without another page; a file may be let go anywhere over the page; and the name of the file says
 * its title, its language and the material it belongs to (./propose.ts), which the fields take as long as nobody chose
 * something else in them. The form is sent by its button as it is without this script.
 */
import { filled, wordsOn } from '../panel/said.ts';
import { choiceOf, proposed, type Taker } from './propose.ts';

/** What the strip says of itself, in the page's language; `{language}` and `{title}` are filled in. */
export interface StripWords {
  missing: string;
  held: string;
  unseen: string;
  /** Said of a new song while no file is chosen. */
  words: string;
  languages: Readonly<Record<string, string>>;
}

const hasFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes('Files') === true;

export function startStrip(document: Document): void {
  const strip = document.querySelector<HTMLFormElement>('form[data-strip]');
  if (strip === null) return;
  const file = strip.querySelector<HTMLInputElement>('input[type="file"]');
  const line = strip.querySelector<HTMLElement>('[data-strip-line]');
  const to = strip.querySelector<HTMLSelectElement>('select[name="to"]');
  const locale = strip.querySelector<HTMLSelectElement>('select[name="locale"]');
  const title = strip.querySelector<HTMLInputElement>('input[name="title"]');
  if (line === null || to === null || locale === null || title === null) return;
  const says = wordsOn(strip) as StripWords;
  const opener = document.querySelector<HTMLAnchorElement>('a[data-strip-open]');

  const takers: Taker[] = [...to.options].flatMap((option) =>
    option.dataset['titles'] === undefined
      ? []
      : [
          {
            id: option.value,
            titles: JSON.parse(option.dataset['titles']) as string[],
            missing: (option.dataset['missing'] ?? '').split(' '),
            number: Number(option.dataset['number']),
          },
        ],
  );
  /** What the lists hold as the page was drawn, and what the person chose in them, which no file's name writes over. */
  const opened = { to: to.value, locale: locale.value };
  const chosen: { to?: string | undefined; locale?: string | undefined } = {};
  // Opened from a row for the language it misses: both are chosen already.
  if (to.selectedOptions[0]?.dataset['title'] !== undefined) Object.assign(chosen, opened);
  let named = '';

  const show = (open: boolean): void => {
    strip.hidden = !open;
    if (opener !== null) opener.hidden = open;
  };

  /** The line under the name: what the choices together do. */
  const tell = (): void => {
    const option = to.selectedOptions[0];
    const material = option?.dataset['title'];
    const language = says.languages[locale.value] ?? '';
    line.classList.remove('ma-line--fault');
    line.textContent =
      material === undefined
        ? file?.files?.length === 0
          ? to.value === 'new.song'
            ? says.words
            : ''
          : says.unseen
        : filled(
            (option?.dataset['missing'] ?? '').split(' ').includes(locale.value)
              ? says.missing
              : says.held,
            {
              language,
              title: material,
            },
          );
  };

  const read = (): void => {
    const [first] = file?.files ?? [];
    if (first === undefined) return;
    const proposal = proposed(first.name);
    const choice = choiceOf(proposal, takers, opened, chosen);
    to.value = choice.to;
    locale.value = choice.locale;
    if (title.value === '' || title.value === named) {
      title.value = proposal.title.slice(0, title.maxLength);
      named = title.value;
    }
    tell();
  };

  to.addEventListener('change', () => {
    chosen.to = to.value;
    tell();
  });
  locale.addEventListener('change', () => {
    chosen.locale = locale.value;
    tell();
  });
  file?.addEventListener('change', read);
  if (strip.hidden && opener !== null) {
    opener.addEventListener('click', (event) => {
      if (file === null || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      show(true);
      file.focus();
      file.click();
    });
    strip.querySelector('[data-strip-close]')?.addEventListener('click', (event) => {
      event.preventDefault();
      strip.reset();
      chosen.to = undefined;
      chosen.locale = undefined;
      line.textContent = '';
      show(false);
      opener.focus();
    });
  }

  if (file === null) return;
  document.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    show(true);
    strip.dataset['over'] = '';
  });
  document.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) delete strip.dataset['over'];
  });
  document.addEventListener('drop', (event) => {
    delete strip.dataset['over'];
    const first = event.dataTransfer?.files[0];
    if (first === undefined) return;
    event.preventDefault();
    // The form takes one file: of several let go together only the first is named, as only the first would be sent.
    const one = new DataTransfer();
    one.items.add(first);
    file.files = one.files;
    file.dispatchEvent(new Event('change', { bubbles: true }));
    strip.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
  });
}
