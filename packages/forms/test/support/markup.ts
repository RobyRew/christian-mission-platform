/**
 * A small reader of the markup a component draws, for the rendering tests (docs/slices/P1-11.md). It finds
 * elements by tag and by attribute, reads attributes whatever their order or quoting, and unescapes
 * entities in text and in attribute values. It is not a validator: it reads what Astro writes.
 */

export interface MarkupText {
  kind: 'text';
  text: string;
}

export interface MarkupElement {
  kind: 'element';
  tag: string;
  attributes: Map<string, string>;
  children: MarkupNode[];
  parent: MarkupElement | null;
}

export type MarkupNode = MarkupText | MarkupElement;

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** Elements whose content is text up to the closing tag and holds no entities. */
const RAW_TEXT_TAGS = new Set(['script', 'style']);

/** Elements whose content is text up to the closing tag, with entities. */
const ESCAPABLE_RAW_TEXT_TAGS = new Set(['textarea', 'title']);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** The text with its character references turned into the characters they stand for. */
export function unescapeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g, (whole, hex, dec, name) => {
    if (typeof hex === 'string') return String.fromCodePoint(Number.parseInt(hex, 16));
    if (typeof dec === 'string') return String.fromCodePoint(Number.parseInt(dec, 10));
    return typeof name === 'string' ? (NAMED_ENTITIES[name] ?? whole) : whole;
  });
}

function newElement(tag: string, parent: MarkupElement | null): MarkupElement {
  return { kind: 'element', tag, attributes: new Map(), children: [], parent };
}

function addText(parent: MarkupElement, text: string): void {
  if (text !== '') parent.children.push({ kind: 'text', text });
}

const ATTRIBUTE = /\s*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;

/** Reads a start tag at `start` (the `<`). Gives its name, attributes, end and whether it closes itself. */
function readStartTag(
  html: string,
  start: number,
): { tag: string; attributes: Map<string, string>; end: number; selfClosing: boolean } | null {
  const nameMatch = /^<([A-Za-z][^\s/>]*)/.exec(html.slice(start, start + 200));
  const rawName = nameMatch?.[1];
  if (rawName === undefined) return null;
  let position = start + 1 + rawName.length;
  const attributes = new Map<string, string>();
  for (;;) {
    while (position < html.length && /\s/.test(html.charAt(position))) position += 1;
    if (position >= html.length) return null;
    if (html.charAt(position) === '>') {
      return { tag: rawName.toLowerCase(), attributes, end: position + 1, selfClosing: false };
    }
    if (html.startsWith('/>', position)) {
      return { tag: rawName.toLowerCase(), attributes, end: position + 2, selfClosing: true };
    }
    if (html.charAt(position) === '/') {
      position += 1;
      continue;
    }
    ATTRIBUTE.lastIndex = position;
    const match = ATTRIBUTE.exec(html);
    const name = match?.[1];
    if (match === null || name === undefined) return null;
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    const lower = name.toLowerCase();
    if (!attributes.has(lower)) attributes.set(lower, unescapeEntities(value));
    position = ATTRIBUTE.lastIndex;
  }
}

/** Parses markup into a tree under a root element named `#root`. */
export function parseMarkup(html: string): MarkupElement {
  const root = newElement('#root', null);
  let current = root;
  let index = 0;
  while (index < html.length) {
    const lt = html.indexOf('<', index);
    if (lt === -1) {
      addText(current, unescapeEntities(html.slice(index)));
      break;
    }
    if (lt > index) addText(current, unescapeEntities(html.slice(index, lt)));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      index = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt);
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    if (html.startsWith('</', lt)) {
      const end = html.indexOf('>', lt);
      const name = html
        .slice(lt + 2, end === -1 ? html.length : end)
        .trim()
        .toLowerCase();
      let node: MarkupElement = current;
      while (node !== root && node.tag !== name) node = node.parent ?? root;
      if (node !== root) current = node.parent ?? root;
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    const tag = readStartTag(html, lt);
    if (tag === null) {
      addText(current, '<');
      index = lt + 1;
      continue;
    }
    const element = newElement(tag.tag, current);
    element.attributes = tag.attributes;
    current.children.push(element);
    index = tag.end;
    if (tag.selfClosing || VOID_TAGS.has(tag.tag)) continue;
    if (RAW_TEXT_TAGS.has(tag.tag) || ESCAPABLE_RAW_TEXT_TAGS.has(tag.tag)) {
      const closing = new RegExp(`</${tag.tag}\\s*>`, 'i');
      const rest = html.slice(index);
      const found = closing.exec(rest);
      const content = found === null ? rest : rest.slice(0, found.index);
      if (RAW_TEXT_TAGS.has(tag.tag)) {
        addText(element, content);
      } else {
        // A browser drops one line feed that directly follows `<textarea>`.
        addText(element, unescapeEntities(content.replace(/^\r?\n/, '')));
      }
      index += found === null ? rest.length : found.index + found[0].length;
      continue;
    }
    current = element;
  }
  return root;
}

/** Every element under `root`, in document order. */
export function elementsOf(root: MarkupElement): MarkupElement[] {
  const found: MarkupElement[] = [];
  const walk = (node: MarkupElement): void => {
    for (const child of node.children) {
      if (child.kind === 'element') {
        found.push(child);
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

/** The elements under `root` with this tag, or that this test accepts, in document order. */
export function findAll(
  root: MarkupElement,
  match: string | ((element: MarkupElement) => boolean),
): MarkupElement[] {
  const test =
    typeof match === 'string' ? (element: MarkupElement) => element.tag === match : match;
  return elementsOf(root).filter(test);
}

/** The one element that matches; it throws when there are none or several, so a test names what it expected. */
export function findOne(
  root: MarkupElement,
  match: string | ((element: MarkupElement) => boolean),
): MarkupElement {
  const found = findAll(root, match);
  const [first] = found;
  if (first === undefined || found.length !== 1) {
    throw new Error(`Expected one element, found ${String(found.length)}.`);
  }
  return first;
}

/** The element whose `id` this is, or null. */
export function byId(root: MarkupElement, id: string): MarkupElement | null {
  return elementsOf(root).find((element) => element.attributes.get('id') === id) ?? null;
}

/** An attribute's unescaped value, `''` for one written without a value, `undefined` when absent. */
export function attribute(element: MarkupElement, name: string): string | undefined {
  return element.attributes.get(name);
}

/** Whether the attribute is present, with or without a value. */
export function hasAttribute(element: MarkupElement, name: string): boolean {
  return element.attributes.has(name);
}

/** The words of an attribute that holds a space-separated list, such as `aria-describedby`. */
export function tokens(element: MarkupElement, name: string): string[] {
  return (element.attributes.get(name) ?? '').split(/\s+/).filter((token) => token !== '');
}

/** The text under an element, entities unescaped, tags dropped. */
export function textOf(element: MarkupElement): string {
  return element.children
    .map((child) => (child.kind === 'text' ? child.text : textOf(child)))
    .join('');
}

/** The text under an element with each run of white space made one space and the ends trimmed. */
export function wordsOf(element: MarkupElement): string {
  return textOf(element).replace(/\s+/g, ' ').trim();
}
