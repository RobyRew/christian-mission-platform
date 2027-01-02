/**
 * Reads the markup of a page drawn by a test: its text, its tags with their attributes, its forms and what describes a
 * field. The pages are drawn as text (Astro's container API), so this reads text and builds no document.
 */

export function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** A tag's attributes, a quoted value holding any character but its quote. */
export const ATTRIBUTES = `((?:[^>"']|"[^"]*"|'[^']*')*)`;

export function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(new RegExp(`<${ATTRIBUTES}>`, 'g'), ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

export function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name !== undefined) {
      attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
    }
  }
  return attributes;
}

export interface Tag {
  attributes: Map<string, string>;
  at: number;
}

export function tags(markup: string, name: string): Tag[] {
  return [...markup.matchAll(new RegExp(`<${name}\\b${ATTRIBUTES}>`, 'gi'))].map((match) => ({
    attributes: attributesOf(match[1] ?? ''),
    at: match.index,
  }));
}

export interface Form {
  attributes: Map<string, string>;
  markup: string;
  inputs: Map<string, Map<string, string>>;
}

export function formsOf(markup: string): Form[] {
  return [...markup.matchAll(new RegExp(`<form\\b${ATTRIBUTES}>([\\s\\S]*?)</form>`, 'gi'))].map(
    (match) => {
      const inner = match[2] ?? '';
      const inputs = new Map<string, Map<string, string>>();
      for (const input of tags(inner, 'input')) {
        const name = input.attributes.get('name');
        if (name !== undefined) inputs.set(name, input.attributes);
      }
      return { attributes: attributesOf(match[1] ?? ''), markup: inner, inputs };
    },
  );
}

/** The text of the elements of `role`; empty when there is none. */
export function roleText(markup: string, role: string): string {
  return [
    ...markup.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>([\\s\\S]*?)</\\1>`, 'gi')),
  ]
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

/** The text of the label whose `for` names `id`. */
export function labelOf(markup: string, id: string): string {
  const match = new RegExp(`<label\\b[^>]*for="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(markup);
  return textOf(match?.[1] ?? '');
}

/** The text of the element `id` of `markup`. */
export function textOfId(markup: string, id: string): string {
  const match = new RegExp(`<(\\w+)\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(markup);
  return textOf(match?.[2] ?? '');
}

/** The forms of a page that post `action`. */
export function formsPosting(markup: string, action: string): Form[] {
  return formsOf(markup).filter((form) => form.inputs.get('action')?.get('value') === action);
}

export function onlyForm(markup: string, action: string, where?: (form: Form) => boolean): Form {
  const [form, ...others] = formsPosting(markup, action).filter((each) => where?.(each) ?? true);
  if (form === undefined || others.length > 0) {
    throw new Error(`Not exactly one form posts ${action}`);
  }
  return form;
}

/** The text areas of a stretch of markup, by name: their attributes and what they hold. */
export function textAreas(
  markup: string,
): Map<string, { attributes: Map<string, string>; text: string }> {
  const found = new Map<string, { attributes: Map<string, string>; text: string }>();
  for (const match of markup.matchAll(
    new RegExp(`<textarea\\b${ATTRIBUTES}>([\\s\\S]*?)</textarea>`, 'gi'),
  )) {
    const attributes = attributesOf(match[1] ?? '');
    const name = attributes.get('name');
    if (name !== undefined) {
      found.set(name, { attributes, text: decoded((match[2] ?? '').replace(/^\r?\n/, '')) });
    }
  }
  return found;
}

/** The texts of the faults that describe a control, through its `aria-describedby`. */
export function describedBy(markup: string, attributes: Map<string, string> | undefined): string[] {
  return (attributes?.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id));
}

/** The buttons of a stretch of markup, each with whether it is drawn as the primary and its label. */
export function buttonsOf(markup: string): { primary: boolean; label: string }[] {
  return [
    ...markup.matchAll(new RegExp(`<(button|a)\\b${ATTRIBUTES}>([\\s\\S]*?)</\\1>`, 'gi')),
  ].flatMap((match) => {
    const attributes = attributesOf(match[2] ?? '');
    const classes = (attributes.get('class') ?? '').split(/\s+/);
    if (match[1]?.toLowerCase() === 'a' && !classes.includes('se-button')) return [];
    return [{ primary: classes.includes('rw-btn--primary'), label: textOf(match[3] ?? '') }];
  });
}
