/**
 * Which fields of a part are drawn while one language is written (docs/slices/P1-22.md, 3.8, "Editor"; docs/slices/
 * P1-23.md, picture 35). English is where a part is made: its pictures, links, figures and order are changed there, with
 * the English words. In Romanian and Spanish only the words stand, each under its English, and a text that has no
 * English yet is not asked for.
 *
 * What is not drawn is sent with the form all the same (`hiddenFields`), so a save of one language keeps the others.
 * ./Fields.astro and the form read the same answer from here.
 */
import type { Locale } from '@platform/i18n';

import { type FieldSpec, pathOf } from './fields.ts';
import type { Values } from './form.ts';

/** How many items of the list at `path` a part holds, by the mark each carries (./form.ts, `blockValues`). */
export function heldItems(values: Values, path: string): number {
  let count = 0;
  while (values[pathOf(pathOf(path, String(count)), 'held')] !== undefined) count += 1;
  return count;
}

/** The names of the controls that are drawn for `specs` in the language `text`. */
export function shownFields(
  specs: readonly FieldSpec[],
  values: Values,
  text: Locale,
  parent = '',
  into = new Set<string>(),
): Set<string> {
  const english = text === 'en';
  const written = (path: string): boolean =>
    (values[`${path}.en`] ?? '').trim() !== '' || (values[`${path}.${text}`] ?? '').trim() !== '';
  const words = (path: string): void => {
    if (english || written(path)) into.add(`${path}.${text}`);
  };
  const own = (...names: readonly string[]): void => {
    if (english) for (const name of names) into.add(name);
  };
  for (const spec of specs) {
    const path = pathOf(parent, spec.name);
    switch (spec.kind) {
      case 'text':
        if (spec.hour) own(pathOf(path, 'hour'));
        words(path);
        break;
      case 'plain':
      case 'number':
      case 'tone':
      case 'contact':
        own(path);
        break;
      case 'when':
        own(pathOf(path, 'kind'), pathOf(path, 'day'));
        if (english || values[pathOf(path, 'kind')] === 'words') words(path);
        break;
      case 'picture':
        own(pathOf(path, 'decorative'), pathOf(path, 'remove'));
        words(pathOf(path, 'alt'));
        break;
      case 'link':
      case 'action':
        own(pathOf(path, 'kind'), pathOf(path, 'href'));
        words(pathOf(path, 'label'));
        break;
      case 'list': {
        const held = heldItems(values, path);
        const slots = english && held < spec.count.max ? held + 1 : held;
        for (let index = 0; index < slots; index += 1) {
          shownFields(spec.fields, values, text, pathOf(path, String(index)), into);
        }
        break;
      }
    }
  }
  return into;
}

/** What the form carries without drawing it: every value of the part that has no control, by its name. */
export function hiddenFields(
  specs: readonly FieldSpec[],
  values: Values,
  shown: ReadonlySet<string>,
): [name: string, value: string][] {
  const own = new Set(specs.map((spec) => spec.name));
  return Object.entries(values).filter(
    ([name]) => own.has(name.split('.')[0] ?? '') && !shown.has(name),
  );
}
