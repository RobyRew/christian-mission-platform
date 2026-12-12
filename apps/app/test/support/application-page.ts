/**
 * Reading a drawn page of `app` as a browser does (docs/slices/P1-12.md, part 3): its text, its links, its
 * forms with the fields each would send when one of its buttons is pressed. A form is found by the action it
 * posts (`OWN_ACTIONS` of components/apply/contract.ts and the steps' `next`, `back` and `leave`), never by
 * its words or its classes.
 */
import {
  type FormClaim,
  issueFormToken,
  readFormToken,
} from '../../../../packages/apply/src/token.ts';

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

const TAG = /<(?:[^>"']|"[^"]*"|'[^']*')*>/g;

/** The main region of a page: without the frame's bar and footer, which every page shares. */
export function mainOf(markup: string): string {
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(markup)?.[1];
  if (main === undefined) throw new Error('The page has no main region');
  return main;
}

/** The texts of markup one element's run at a time, in order, without its styles and scripts. */
export function blocksOf(markup: string): string[] {
  return markup
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|template)\b[\s\S]*?<\/\1>/gi, '\u0000')
    .replace(TAG, '\u0000')
    .split('\u0000')
    .map((block) => decoded(block).replace(/\s+/g, ' ').trim())
    .filter((block) => block !== '');
}

/** The text of markup as one line. */
export function textOf(markup: string): string {
  return blocksOf(markup).join(' ');
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name !== undefined)
      attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
  }
  return attributes;
}

/** A link of a page: where it leads, resolved against the page's address. */
export interface Link {
  href: URL;
  text: string;
}

export function linksOf(markup: string, page: URL): Link[] {
  return [...markup.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a>/gi)].flatMap(
    (match) => {
      const href = attributesOf(match[1] ?? '').get('href');
      return href === undefined
        ? []
        : [{ href: new URL(href, page), text: textOf(match[2] ?? '') }];
    },
  );
}

interface Control {
  tag: 'input' | 'select' | 'textarea' | 'button';
  attributes: Map<string, string>;
  /** The value the browser would send: a text area's content, a select's chosen option. */
  value: string;
}

export interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
}

function controlsOf(markup: string): Control[] {
  const controls: Control[] = [];
  const pattern =
    /<(input|button)\b((?:[^>"']|"[^"]*"|'[^']*')*)>|<(select)\b([^>]*)>([\s\S]*?)<\/select>|<(textarea)\b([^>]*)>([\s\S]*?)<\/textarea>/gi;
  for (const match of markup.matchAll(pattern)) {
    if (match[1] !== undefined) {
      const tag = match[1].toLowerCase() === 'button' ? 'button' : 'input';
      const attributes = attributesOf(match[2] ?? '');
      controls.push({ tag, attributes, value: attributes.get('value') ?? '' });
    } else if (match[3] !== undefined) {
      const options = [...(match[5] ?? '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(
        (option) => {
          const attributes = attributesOf(option[1] ?? '');
          return {
            value: attributes.get('value') ?? textOf(option[2] ?? ''),
            selected: attributes.has('selected'),
          };
        },
      );
      const chosen = options.find((option) => option.selected) ?? options[0];
      controls.push({
        tag: 'select',
        attributes: attributesOf(match[4] ?? ''),
        value: chosen?.value ?? '',
      });
    } else if (match[6] !== undefined) {
      controls.push({
        tag: 'textarea',
        attributes: attributesOf(match[7] ?? ''),
        // A text area drops the one line break that follows its opening tag.
        value: decoded((match[8] ?? '').replace(/^\r?\n/, '')),
      });
    }
  }
  return controls;
}

/** Every form of a page with its controls, the ones outside it that name it by its id included. */
export function formsOf(markup: string): Form[] {
  const all = controlsOf(markup);
  return [...markup.matchAll(/<form\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/form>/gi)].map(
    (match) => {
      const attributes = attributesOf(match[1] ?? '');
      const inner = match[2] ?? '';
      const id = attributes.get('id');
      const outside =
        id === undefined ? [] : all.filter((control) => control.attributes.get('form') === id);
      return { attributes, markup: inner, controls: [...controlsOf(inner), ...outside] };
    },
  );
}

function posts(form: Form, action: string): boolean {
  return (
    (form.attributes.get('method') ?? 'get').toLowerCase() === 'post' &&
    form.controls.some(
      (control) => control.attributes.get('name') === 'action' && control.value === action,
    )
  );
}

/** The forms of a page that post `action`, by a hidden field or by one of their buttons. */
export function formsFor(markup: string, action: string): Form[] {
  return formsOf(markup).filter((form) => posts(form, action));
}

/** The one form of a page that posts `action`; fails when there is none or more than one. */
export function formFor(markup: string, action: string): Form {
  const found = formsFor(markup, action);
  const [form] = found;
  if (form === undefined || found.length > 1) {
    throw new Error(`${String(found.length)} forms of the page post the action ${action}`);
  }
  return form;
}

/** The value of the control `name`, or undefined when the form has none. */
export function valueOf(form: Form, name: string): string | undefined {
  return form.controls.find((control) => control.attributes.get('name') === name)?.value;
}

/**
 * What a browser sends from `form` when its button for `action` is pressed: every named control with its
 * value, a checkbox or a radio only when checked, the pressed button only; then `changes` set over it.
 */
export function bodyOf(
  form: Form,
  action: string,
  changes: Record<string, string | null> = {},
): URLSearchParams {
  const body = new URLSearchParams();
  let pressed = false;
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    const type = control.attributes.get('type') ?? (control.tag === 'button' ? 'submit' : 'text');
    if (name === undefined || control.attributes.has('disabled')) continue;
    if (type === 'button' || type === 'reset' || type === 'file') continue;
    if (type === 'submit' || type === 'image') {
      // A form whose action is a hidden field may name its button otherwise, such as `confirm`.
      const ours = name !== 'action' || control.value === action;
      if (pressed || !ours) continue;
      pressed = true;
    }
    if ((type === 'checkbox' || type === 'radio') && !control.attributes.has('checked')) continue;
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    if (value !== null) body.append(name, value);
  }
  return body;
}

/** The path a form posts to: its `action` attribute against the page's own address. */
export function targetOf(form: Form, page: URL): string {
  const url = new URL(form.attributes.get('action') ?? '', page);
  return `${url.pathname}${url.search}`;
}

/**
 * The claim of a form token, whatever its age, and the key it was signed with: the one of `keys`, the keys of
 * the accounts (ruling 68), that reads it.
 */
export function signedClaim(
  keys: Iterable<Uint8Array>,
  token: string,
): { key: Uint8Array; claim: FormClaim } {
  for (const key of keys) {
    for (const ahead of [0, 10_000]) {
      const read = readFormToken(key, token, Date.now() + ahead);
      if (read.ok) return { key, claim: read.claim };
    }
  }
  throw new Error("The page's form token is read with the key of no account");
}

/**
 * The same form token as if its page had been drawn `ms` milliseconds ago: what it names is kept, its
 * submission id included, and it is signed again under the key of the same account. A test so posts as a
 * person who took that long. `changes` are put into the claim.
 */
export function aged(
  keys: Iterable<Uint8Array>,
  token: string,
  ms = 10_000,
  changes: Partial<FormClaim> = {},
): string {
  const { key, claim } = signedClaim(keys, token);
  return issueFormToken(key, { ...claim, ...changes, at: Date.now() - ms });
}
