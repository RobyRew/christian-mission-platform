/**
 * What a form that gathers its changes before they are saved would say of a page nobody touched
 * (src/components/season-editor/changes.ts): the fields it was given in `data-stored` are compared with what is drawn in
 * them, a box as `true` or `false`, as its script does. One that differs is a change the bar counts at once.
 */
import { attributesOf, formsOf, tags, textAreas } from './markup.ts';

/** What the select `name` of a form sends: the option that is chosen, or the first. */
function chosenIn(markup: string, name: string): string | undefined {
  for (const [, source = '', options = ''] of markup.matchAll(
    /<select\b([^>]*)>([\s\S]*?)<\/select>/g,
  )) {
    if (attributesOf(source).get('name') !== name) continue;
    const all = tags(options, 'option').map(({ attributes }) => attributes);
    return (all.find((option) => option.has('selected')) ?? all[0])?.get('value') ?? '';
  }
  return undefined;
}

/** How many forms gather their changes, and the fields that count as changed, each with its form's name. */
export function uncounted(markup: string): { forms: number; changed: string[] } {
  const forms = formsOf(markup).filter(({ attributes }) => attributes.has('data-changes'));
  return {
    forms: forms.length,
    changed: forms.flatMap(({ attributes, inputs, markup: inner }) => {
      const stored = JSON.parse(attributes.get('data-stored') ?? '{}') as Record<string, string>;
      const areas = textAreas(inner);
      return Object.entries(stored).flatMap(([name, was]) => {
        const input = inputs.get(name);
        const drawn =
          input === undefined
            ? (areas.get(name)?.text ?? chosenIn(inner, name))
            : input.get('type') === 'checkbox'
              ? String(input.has('checked'))
              : (input.get('value') ?? '');
        return drawn === undefined || drawn.trim() === was.trim()
          ? []
          : [`${attributes.get('aria-labelledby') ?? ''} ${name}`];
      });
    }),
  };
}
