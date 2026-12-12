/**
 * Reading the pages of an applicant as a browser does (docs/slices/P1-12.md, part 3): a page's markup as a
 * tree of elements, the controls a form owns, what it posts when one of its buttons is pressed, the words
 * beside a field, and the page's announcements. It knows no component of the pages: a form is found by its
 * action, its fields' names and its token, as the contract of part 3 gives them.
 */

export interface Element {
  tag: string;
  attributes: ReadonlyMap<string, string>;
  children: (Element | string)[];
  parent: Element | undefined;
  /** The place of its opening tag among the page's, so that two elements can be told before and after. */
  order: number;
}

const VOID = new Set([
  ...['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source'],
  ...['track', 'wbr'],
]);

/** The elements whose content is text up to their own closing tag. */
const RAW = new Set(['script', 'style', 'textarea', 'title']);

/** The elements whose content is no word of the page. */
const SILENT = new Set(['script', 'style', 'template', 'noscript', 'head', 'svg']);

const NAMED: Readonly<Record<string, string>> = {
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  amp: '&',
};

function decoded(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi,
    (whole, hex?: string, decimal?: string, name?: string) => {
      if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
      if (decimal !== undefined) return String.fromCodePoint(Number(decimal));
      return NAMED[name ?? ''] ?? whole;
    },
  );
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name === undefined) continue;
    attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
  }
  return attributes;
}

/** The markup as a tree. A closing tag closes the nearest open element of its name, and those in it. */
export function parse(markup: string): Element {
  const root: Element = {
    tag: '#document',
    attributes: new Map(),
    children: [],
    parent: undefined,
    order: 0,
  };
  let open = root;
  let order = 0;
  let at = 0;
  const pattern =
    /<!--[\s\S]*?-->|<!(?:[^>])*>|<(\/?)([a-z][a-z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (;;) {
    pattern.lastIndex = at;
    const match = pattern.exec(markup);
    const until = match?.index ?? markup.length;
    if (until > at) open.children.push(decoded(markup.slice(at, until)));
    if (match === null) return root;
    at = pattern.lastIndex;
    const [, closing, name, rest = ''] = match;
    if (name === undefined) continue;
    const tag = name.toLowerCase();
    if (closing === '/') {
      let closed: Element | undefined = open;
      while (closed !== undefined && closed.tag !== tag) closed = closed.parent;
      if (closed?.parent !== undefined) open = closed.parent;
      continue;
    }
    order += 1;
    const element: Element = {
      tag,
      attributes: attributesOf(rest),
      children: [],
      parent: open,
      order,
    };
    open.children.push(element);
    if (VOID.has(tag) || (rest.endsWith('/') && tag !== 'a')) continue;
    if (RAW.has(tag)) {
      const end = markup.toLowerCase().indexOf(`</${tag}`, at);
      const stop = end < 0 ? markup.length : end;
      element.children.push(decoded(markup.slice(at, stop)));
      const closed = markup.indexOf('>', stop);
      at = closed < 0 ? markup.length : closed + 1;
      continue;
    }
    open = element;
  }
}

/** Every element under `element` that `wanted` takes, in the page's order. */
export function all(element: Element, wanted: (each: Element) => boolean): Element[] {
  const found: Element[] = [];
  for (const child of element.children) {
    if (typeof child === 'string') continue;
    if (wanted(child)) found.push(child);
    found.push(...all(child, wanted));
  }
  return found;
}

/** The words of an element, white space drawn together; nothing of a script, a style or the head. */
export function wordsOf(element: Element): string {
  const raw = (each: Element): string =>
    each.children
      .map((child) => {
        if (typeof child === 'string') return child;
        return SILENT.has(child.tag) ? ' ' : ` ${raw(child)} `;
      })
      .join('');
  return raw(element).replace(/\s+/g, ' ').trim();
}

/** The words of every element of an ARIA role (`alert`, `status`), joined. */
export function announced(page: Element, role: 'alert' | 'status'): string {
  return all(page, (each) => each.attributes.get('role') === role)
    .map(wordsOf)
    .filter((words) => words !== '')
    .join(' | ');
}

/** The language of the document. */
export function languageOf(page: Element): string | undefined {
  return all(page, (each) => each.tag === 'html')[0]?.attributes.get('lang');
}

export interface Control {
  element: Element;
  tag: 'input' | 'select' | 'textarea' | 'button';
  name: string;
  /** `type` of an input or a button, in lower case; the tag for the others. */
  type: string;
  /** What it posts when it posts. */
  value: string;
  /** For a checkbox or a radio button, whether it is ticked. */
  checked: boolean;
  disabled: boolean;
}

function isControl(element: Element): boolean {
  return ['input', 'select', 'textarea', 'button'].includes(element.tag);
}

function optionValue(option: Element): string {
  return option.attributes.get('value') ?? wordsOf(option);
}

function controlOf(element: Element): Control {
  const { attributes } = element;
  const tag = element.tag as Control['tag'];
  let type: string = tag;
  let value = attributes.get('value') ?? '';
  if (tag === 'input') type = (attributes.get('type') ?? 'text').toLowerCase();
  if (tag === 'button') type = (attributes.get('type') ?? 'submit').toLowerCase();
  if ((type === 'checkbox' || type === 'radio') && !attributes.has('value')) value = 'on';
  if (tag === 'textarea') {
    const [text] = element.children;
    // A text area drops the one line break that follows its opening tag.
    value = (typeof text === 'string' ? text : '').replace(/^\r?\n/, '');
  }
  if (tag === 'select') {
    const options = all(element, (each) => each.tag === 'option');
    const chosen = options.find((option) => option.attributes.has('selected')) ?? options[0];
    value = chosen === undefined ? '' : optionValue(chosen);
  }
  return {
    element,
    tag,
    name: attributes.get('name') ?? '',
    type,
    value,
    checked: attributes.has('checked'),
    disabled: attributes.has('disabled'),
  };
}

export interface Form {
  element: Element;
  controls: Control[];
}

function formOf(element: Element): Element | undefined {
  let each = element.parent;
  while (each !== undefined && each.tag !== 'form') each = each.parent;
  return each;
}

/** Every form of the page with the controls it owns: those in it, and those that name it by `form`. */
export function formsOf(page: Element): Form[] {
  const controls = all(page, isControl);
  return all(page, (each) => each.tag === 'form').map((form) => {
    const id = form.attributes.get('id');
    return {
      element: form,
      controls: controls
        .filter((control) => {
          const named = control.attributes.get('form');
          return named === undefined ? formOf(control) === form : named === id;
        })
        .map(controlOf),
    };
  });
}

/** The controls of a form posted under `name`. */
export function named(form: Form, name: string): Control[] {
  return form.controls.filter((control) => control.name === name);
}

/** The value of the form's one hidden or typed field `name`, or `undefined` without one. */
export function valueIn(form: Form, name: string): string | undefined {
  return named(form, name)[0]?.value;
}

/** The values of the ticked boxes or buttons posted under `name`. */
export function ticked(form: Form, name: string): string[] {
  return named(form, name)
    .filter((control) => control.checked)
    .map((control) => control.value);
}

/** The values the form's buttons post as `action`. */
export function actionsOf(form: Form): string[] {
  return named(form, 'action').map((control) => control.value);
}

/** What a test changes in a form before it posts it: a value, several, or none of the field at all. */
export type Changes = Readonly<Record<string, string | readonly string[] | null>>;

/**
 * The entries a browser posts when the button `action` of the form is pressed: each named control as it is
 * drawn (a box or a radio button when ticked, no file), the button, and then `changes` in their place.
 */
export function entriesOf(
  form: Form,
  action: string | undefined,
  changes: Changes = {},
): [string, string][] {
  const entries: [string, string][] = [];
  for (const control of form.controls) {
    if (control.name === '' || control.disabled || Object.hasOwn(changes, control.name)) continue;
    if (control.tag === 'button' || ['submit', 'image', 'reset', 'button'].includes(control.type)) {
      continue;
    }
    if (control.type === 'file') continue;
    if ((control.type === 'checkbox' || control.type === 'radio') && !control.checked) continue;
    if (control.name === 'action' && action !== undefined) continue;
    entries.push([control.name, control.value]);
  }
  if (action !== undefined && !Object.hasOwn(changes, 'action')) entries.push(['action', action]);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) continue;
    for (const each of typeof value === 'string' ? [value] : value) entries.push([name, each]);
  }
  return entries;
}

/** The path a form posts to, against the path of the page it is on. */
export function targetOf(form: Form, page: string): string {
  const action = form.element.attributes.get('action');
  if (action === undefined || action === '') return page;
  const url = new URL(action, `http://page.invalid${page}`);
  return `${url.pathname}${url.search}`;
}

/**
 * The words the page gives beside a field: those of the elements its control, or the `fieldset` around it,
 * names in `aria-describedby`. The fault of a field is found here and nowhere else, so a fault drawn only
 * in a summary is not taken for one beside the field.
 */
export function besideField(page: Element, form: Form, name: string): string {
  const ids = new Set<string>();
  for (const control of named(form, name)) {
    const places: Element[] = [control.element];
    let each = control.element.parent;
    while (each !== undefined && each !== form.element) {
      if (each.tag === 'fieldset') {
        places.push(each);
        break;
      }
      each = each.parent;
    }
    for (const place of places) {
      for (const id of (place.attributes.get('aria-describedby') ?? '').split(/\s+/)) ids.add(id);
      for (const id of (place.attributes.get('aria-errormessage') ?? '').split(/\s+/)) ids.add(id);
    }
  }
  return all(page, (each) => ids.has(each.attributes.get('id') ?? '\u0000'))
    .map(wordsOf)
    .join(' ');
}

/**
 * The words of the page's main part that stand before the first field of a form a person fills: where a
 * step's summary is (decision 14, "a summary above").
 */
export function wordsAbove(page: Element, form: Form): string {
  const first = form.controls.find(
    (control) => control.type !== 'hidden' && control.element.attributes.get('tabindex') !== '-1',
  );
  const until = first?.element.order ?? 0;
  const before = (element: Element): string =>
    element.children
      .map((child) => {
        if (typeof child === 'string') return child;
        return child.order < until && !SILENT.has(child.tag) ? ` ${before(child)} ` : ' ';
      })
      .join('');
  const [main] = all(page, (each) => each.tag === 'main');
  return main === undefined ? '' : before(main).replace(/\s+/g, ' ').trim();
}

/** Whether `words` name the day `day` (`YYYY-MM-DD`): its number beside its month, long or short. */
export function namesDay(words: string, day: string, locale = 'en'): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  const number = String(date.getUTCDate());
  const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' })
    .format(date)
    .slice(0, 3);
  return (
    new RegExp(`\\b${number}(?:st|nd|rd|th)?\\.?(?: of| de)? ${month}`, 'i').test(words) ||
    new RegExp(`\\b${month}\\p{L}*\\.? ${number}\\b`, 'iu').test(words)
  );
}
