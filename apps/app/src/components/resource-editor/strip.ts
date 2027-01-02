/**
 * The quicker ways of the strip that adds a material (AddStrip.astro). "Add" at the end of the title opens the strip and
 * the browser's chooser without another page; a file may be let go anywhere over the page; and the name of the file says
 * its title, its language and the material it belongs to (./propose.ts), which the fields take as long as nobody chose
 * something else in them. A strip that was opened for a link becomes one for the file that is let go. The form is sent by
 * its button as it is without this script.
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
  /** Of a strip opened for a link: what leads back to the link once a file took its place, and the note of the title. */
  link?: { words: string; href: string; title: string } | undefined;
}

const hasFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes('Files') === true;

export function startStrip(document: Document): void {
  const strip = document.querySelector<HTMLFormElement>('form[data-strip]');
  if (strip === null) return;
  const file = strip.querySelector<HTMLInputElement>('input[type="file"]');
  /** The field of the file while the strip takes a link: it is not in the page, and posts nothing. */
  let kept = strip.querySelector<HTMLFieldSetElement>('fieldset[data-strip-file]');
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
        ? kept === null && file?.files?.length === 0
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

  /** The strip takes a file from now on: what was typed as a link goes, and "Use a link" leads back to it. */
  const takeFile = (): void => {
    if (kept === null) return;
    for (const part of strip.querySelectorAll('[data-strip-link]')) part.remove();
    kept.replaceWith(...kept.childNodes);
    kept = null;
    const other = strip.querySelector<HTMLAnchorElement>('a[data-strip-other]');
    if (other !== null && says.link !== undefined) {
      other.href = says.link.href;
      other.textContent = says.link.words;
      title.placeholder = says.link.title;
    }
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
    takeFile();
    // The form takes one file: of several let go together only the first is named, as only the first would be sent.
    const one = new DataTransfer();
    one.items.add(first);
    file.files = one.files;
    file.dispatchEvent(new Event('change', { bubbles: true }));
    strip.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
  });
}
