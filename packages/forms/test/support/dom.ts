/**
 * A small stand-in for a browser's document, for the tests of the browser script `src/client.ts`
 * (docs/slices/P1-11.md). No browser runs the script in part 1, and the repository has no DOM library, so
 * this builds elements from the tree that ./markup.ts reads out of a component's markup and gives the script
 * the part of the DOM it uses: attributes, `textContent`, the selectors it writes (a tag, `[name]` and
 * `[name="value"]`, and lists of them), `closest`, `contains`, focus, the properties of inputs, buttons and
 * forms, and events that bubble.
 *
 * It is not a DOM: it does what the script asks of one, and nothing more.
 */
import { textOf, type MarkupElement } from './markup.ts';

type Listener = (event: FakeEvent) => void;

export class FakeEvent {
  readonly type: string;
  target: FakeNode | null = null;
  readonly relatedTarget: FakeNode | null;
  readonly persisted: boolean;
  defaultPrevented = false;

  constructor(type: string, init: { relatedTarget?: FakeNode | null; persisted?: boolean } = {}) {
    this.type = type;
    this.relatedTarget = init.relatedTarget ?? null;
    this.persisted = init.persisted ?? false;
  }

  preventDefault(): void {
    this.defaultPrevented = true;
  }
}

class EventTargetish {
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  fire(event: FakeEvent): void {
    for (const listener of this.listeners.get(event.type) ?? []) listener(event);
  }
}

export class FakeNode extends EventTargetish {
  parentNode: FakeElement | null = null;

  contains(other: unknown): boolean {
    let node = other instanceof FakeNode ? other : null;
    while (node !== null) {
      if (node === this) return true;
      node = node.parentNode;
    }
    return false;
  }
}

export class FakeText extends FakeNode {
  readonly data: string;

  constructor(data: string) {
    super();
    this.data = data;
  }
}

/** One compound selector: a tag or none, and attributes that must be present or equal a value. */
interface Compound {
  tag: string | null;
  attributes: { name: string; value: string | null }[];
}

function parseSelector(selector: string): Compound[] {
  return selector.split(',').map((part) => {
    const text = part.trim();
    const match = /^([a-z][a-z0-9]*)?((?:\[[^\]]+\])*)$/i.exec(text);
    if (match === null) throw new Error(`The stand-in document reads no selector like ${text}.`);
    const attributes = Array.from((match[2] ?? '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)).map(
      (found) => ({ name: found[1] ?? '', value: found[2] ?? null }),
    );
    return { tag: match[1]?.toLowerCase() ?? null, attributes };
  });
}

export class FakeElement extends FakeNode {
  readonly tag: string;
  readonly owner: FakeDocument;
  readonly attributes = new Map<string, string>();
  childNodes: FakeNode[] = [];

  constructor(tag: string, owner: FakeDocument) {
    super();
    this.tag = tag;
    this.owner = owner;
  }

  get tagName(): string {
    return this.tag.toUpperCase();
  }

  get id(): string {
    return this.getAttribute('id') ?? '';
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  get textContent(): string {
    return this.childNodes
      .map((child) =>
        child instanceof FakeText
          ? child.data
          : child instanceof FakeElement
            ? child.textContent
            : '',
      )
      .join('');
  }

  set textContent(value: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (value !== '') this.append(new FakeText(value));
  }

  append(child: FakeNode): void {
    child.parentNode = this;
    this.childNodes.push(child);
  }

  /** Takes the element out of its parent. */
  remove(): void {
    const parent = this.parentNode;
    if (parent === null) return;
    parent.childNodes = parent.childNodes.filter((child) => child !== this);
    this.parentNode = null;
  }

  /** Every element under this one, in document order. */
  descendants(): FakeElement[] {
    const found: FakeElement[] = [];
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) found.push(child, ...child.descendants());
    }
    return found;
  }

  matches(selector: string): boolean {
    return parseSelector(selector).some(
      (compound) =>
        (compound.tag === null || compound.tag === this.tag) &&
        compound.attributes.every(({ name, value }) =>
          value === null ? this.hasAttribute(name) : this.getAttribute(name) === value,
        ),
    );
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.descendants().filter((element) => element.matches(selector));
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this;
    return this.parentNode?.closest(selector) ?? null;
  }

  focus(): void {
    this.owner.activeElement = this;
  }
}

export class FakeInput extends FakeElement {
  value: string;
  checked: boolean;
  disabled: boolean;
  readonly files: { length: number } | null;

  constructor(owner: FakeDocument, attributes: Map<string, string>) {
    super('input', owner);
    for (const [name, value] of attributes) this.attributes.set(name, value);
    const type = this.type;
    this.value = attributes.get('value') ?? (type === 'radio' || type === 'checkbox' ? 'on' : '');
    this.checked = attributes.has('checked');
    this.disabled = attributes.has('disabled');
    this.files = type === 'file' ? { length: 0 } : null;
  }

  get name(): string {
    return this.getAttribute('name') ?? '';
  }

  get type(): string {
    return (this.getAttribute('type') ?? 'text').toLowerCase();
  }
}

export class FakeTextArea extends FakeElement {
  value = '';
  disabled = false;

  get name(): string {
    return this.getAttribute('name') ?? '';
  }
}

export class FakeButton extends FakeElement {
  disabled = false;

  get type(): string {
    return (this.getAttribute('type') ?? 'submit').toLowerCase();
  }
}

export class FakeForm extends FakeElement {
  get elements(): FakeElement[] {
    return this.descendants().filter((element) =>
      ['input', 'textarea', 'button', 'select'].includes(element.tag),
    );
  }

  get noValidate(): boolean {
    return this.hasAttribute('novalidate');
  }

  set noValidate(value: boolean) {
    if (value) this.setAttribute('novalidate', '');
    else this.removeAttribute('novalidate');
  }
}

export class FakeDocument {
  readonly root: FakeElement;
  activeElement: FakeElement | null = null;

  constructor() {
    this.root = new FakeElement('#document', this);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.root.querySelectorAll(selector);
  }

  querySelector(selector: string): FakeElement | null {
    return this.root.querySelector(selector);
  }
}

export class FakeWindow extends EventTargetish {}

/** Sends an event to `target` and to each element above it, as a bubbling event goes. */
export function dispatch(target: FakeNode, event: FakeEvent): FakeEvent {
  event.target = target;
  let node: FakeNode | null = target;
  while (node !== null) {
    node.fire(event);
    node = node.parentNode;
  }
  return event;
}

function build(source: MarkupElement, owner: FakeDocument): FakeElement {
  let element: FakeElement;
  switch (source.tag) {
    case 'input':
      return new FakeInput(owner, source.attributes);
    case 'textarea':
      element = new FakeTextArea('textarea', owner);
      break;
    case 'button':
      element = new FakeButton('button', owner);
      break;
    case 'form':
      element = new FakeForm('form', owner);
      break;
    default:
      element = new FakeElement(source.tag, owner);
  }
  for (const [name, value] of source.attributes) element.attributes.set(name, value);
  for (const child of source.children) {
    element.append(child.kind === 'text' ? new FakeText(child.text) : build(child, owner));
  }
  if (element instanceof FakeTextArea) element.value = textOf(source);
  return element;
}

/** A document holding the elements of a parsed markup tree (its `#root`). */
export function documentOf(markup: MarkupElement): FakeDocument {
  const document = new FakeDocument();
  for (const child of markup.children) {
    document.root.append(child.kind === 'text' ? new FakeText(child.text) : build(child, document));
  }
  return document;
}

/** The names under which the browser script looks for the DOM, bound to the stand-ins. */
export function globalsOf(document: FakeDocument, window: FakeWindow): Record<string, unknown> {
  return {
    document,
    window,
    Node: FakeNode,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeInput,
    HTMLTextAreaElement: FakeTextArea,
    HTMLButtonElement: FakeButton,
    HTMLFormElement: FakeForm,
  };
}
