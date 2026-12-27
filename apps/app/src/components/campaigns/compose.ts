/**
 * What a script adds to the page of a message (ComposeScreen.astro), which works without it: the message is drawn beside
 * the form as it is typed, a language without words says so on its chip, a marker is written where the cursor stands, a
 * name is found among many, and once somebody chose other people the number on the button is no longer said.
 */

import { filled, type Values } from './fill.ts';

const form = document.querySelector<HTMLFormElement>('form[data-message]');
if (form !== null) start(form);

/** The languages, the first of which stands in for one without words: as `fallbackOf` of written.ts has it. */
interface Language {
  language: string;
  name: string;
  empty: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function valuesOf(text: string | undefined): Values {
  const given: unknown = JSON.parse(text ?? '{}');
  return isRecord(given)
    ? Object.fromEntries(
        Object.entries(given).filter(
          (each): each is [string, string] => typeof each[1] === 'string',
        ),
      )
    : {};
}

function languagesOf(text: string | undefined): Language[] {
  const given: unknown = JSON.parse(text ?? '[]');
  return Array.isArray(given)
    ? given.filter(isRecord).map((each) => ({
        language: String(each['language']),
        name: String(each['name']),
        empty: String(each['empty']),
      }))
    : [];
}

function paragraphOf(text: string, kind = ''): HTMLParagraphElement {
  const paragraph = document.createElement('p');
  paragraph.className = kind;
  paragraph.textContent = text;
  return paragraph;
}

function start(form: HTMLFormElement): void {
  const page = form.closest<HTMLElement>('.cm-compose') ?? form;
  const chips = form.querySelector<HTMLElement>('[data-languages]');
  const languages = languagesOf(chips?.dataset['languages']);
  const field = (name: string): HTMLInputElement | HTMLTextAreaElement | undefined => {
    const found = form.elements.namedItem(name);
    return found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement
      ? found
      : undefined;
  };
  const words = (part: 'subject' | 'body', language: string): string =>
    field(`${part}.${language}`)?.value.trim() ?? '';
  const isFull = ({ language }: Language): boolean =>
    words('subject', language) !== '' && words('body', language) !== '';

  /** The message of each language, written in it or in the one that stands in for it. */
  const draw = (): void => {
    const fallback =
      languages.find(isFull) ??
      languages.find(
        (each) => words('subject', each.language) + words('body', each.language) !== '',
      );
    for (const each of languages) {
      const label = chips?.querySelector(
        `label:has(input[value="${each.language}"]) > span:last-child`,
      );
      if (label) label.textContent = isFull(each) ? each.name : each.empty;
      const panel = page.querySelector<HTMLElement>(`.cm-read[data-language="${each.language}"]`);
      if (panel === null) continue;
      const own = isFull(each) || fallback === undefined ? each : fallback;
      const values = valuesOf(panel.dataset['values']);
      const subject = panel.querySelector<HTMLElement>('[data-mail-subject]');
      const body = panel.querySelector('[data-mail-body]');
      const title = filled(words('subject', own.language), values);
      if (subject) {
        subject.textContent = title;
        subject.hidden = title === '';
      }
      const paragraphs = filled(words('body', own.language), values)
        .split(/\n\s*\n/)
        .map((text) => text.trim())
        .filter((text) => text !== '')
        .map((text) => paragraphOf(text));
      body?.replaceChildren(
        ...(title === '' && paragraphs.length === 0
          ? [paragraphOf(panel.dataset['empty'] ?? '', 'cm-message-none')]
          : paragraphs),
      );
    }
  };

  /** Where the last marker goes: the field that was written in last. */
  let last: HTMLInputElement | HTMLTextAreaElement | undefined;
  form.addEventListener('focusin', ({ target }) => {
    if (
      (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
      /^(?:subject|body)\./.test(target.name)
    ) {
      last = target;
    }
  });
  form.addEventListener('input', ({ target }) => {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    if (!/^(?:subject|body)\./.test(target.name)) return;
    // What was typed would be lost with a link to the words of another message.
    form.querySelector('.cm-start')?.setAttribute('hidden', '');
    draw();
  });
  form.addEventListener('click', ({ target }) => {
    const marker = target instanceof Element ? target.closest<HTMLElement>('[data-marker]') : null;
    const code = marker?.dataset['marker'];
    if (code === undefined) return;
    const language = form.querySelector<HTMLInputElement>('input[name="language"]:checked')?.value;
    const into =
      last?.name.endsWith(`.${language ?? ''}`) === true ? last : field(`body.${language ?? ''}`);
    if (into === undefined) return;
    into.setRangeText(code, into.selectionStart ?? 0, into.selectionEnd ?? 0, 'end');
    into.focus();
    into.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Other people than the ones the draft was kept for: their number is not known before the next save.
  form.addEventListener('change', ({ target }) => {
    if (!(target instanceof HTMLInputElement)) return;
    if (!/^(?:whom|region|teams|statuses|roles|regions|seasons|people)$/.test(target.name)) return;
    form.querySelector('[data-who]')?.setAttribute('hidden', '');
    const send = page.querySelector<HTMLElement>('[data-plain]');
    const label = send?.querySelector('button > span');
    if (send && label) label.textContent = send.dataset['plain'] ?? label.textContent;
  });

  const people = form.querySelector<HTMLElement>('[data-people]');
  const find = people?.querySelector<HTMLElement>('.cm-find');
  const input = find?.querySelector('input');
  if (people && find && input) {
    find.hidden = false;
    const plain = (text: string): string =>
      text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
    input.addEventListener('input', () => {
      const asked = plain(input.value.trim());
      for (const chip of people.querySelectorAll<HTMLElement>('.mp-chip')) {
        chip.hidden = !plain(chip.textContent).includes(asked);
      }
    });
  }
}
