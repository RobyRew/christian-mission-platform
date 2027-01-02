/**
 * What the script of the page editor asks before something typed is left behind (docs/slices/P1-22.md, repair 8;
 * ./typing.ts): whether a field holds something else than it was drawn with, where a link leads, and whether the server
 * can be reached at all. Nothing here touches the page.
 */
/** What a field is at rest and what it holds, as the browser tells it. */
export interface FieldState {
  type: string;
  value: string;
  defaultValue?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  options?: Iterable<{ selected: boolean; defaultSelected: boolean }>;
}

/** The kinds of controls nobody types in: a file belongs to the form of its upload. */
const NOT_TYPED: ReadonlySet<string> = new Set([
  'hidden',
  'file',
  'submit',
  'button',
  'reset',
  'fieldset',
]);

const oneLineEnd = (text: string): string => text.replace(/\r\n?/g, '\n');

/** Whether a field holds something else than it was drawn with. */
export function isTyped(field: FieldState): boolean {
  if (NOT_TYPED.has(field.type)) return false;
  if (field.options !== undefined) {
    const options = [...field.options];
    // A menu drawn without a choice stands on its first one.
    const drawn = Math.max(
      options.findIndex((option) => option.defaultSelected),
      0,
    );
    return options.findIndex((option) => option.selected) !== drawn;
  }
  if (field.type === 'checkbox' || field.type === 'radio') {
    return field.checked !== field.defaultChecked;
  }
  const drawn = oneLineEnd(field.defaultValue ?? '');
  // A field of one line leaves the line ends of its text out.
  return oneLineEnd(field.value) !== (field.type === 'textarea' ? drawn : drawn.replace(/\n/g, ''));
}

/**
 * Where a link leads from the page at `here`: `away`, to a place `within` it, or `aside`, which leaves the page as it
 * is (another tab, a file to keep, a number to call).
 */
export function leadOf(
  link: { href: string; target: string; download: boolean },
  here: string,
): 'away' | 'within' | 'aside' {
  if (link.download || (link.target !== '' && link.target !== '_self')) return 'aside';
  const [to, from] = [new URL(link.href), new URL(here)];
  if (to.protocol !== 'http:' && to.protocol !== 'https:') return 'aside';
  const same = to.origin === from.origin && to.pathname === from.pathname;
  return same && to.search === from.search && link.href.includes('#') ? 'within' : 'away';
}

/** Answered to anybody, without the database: whether the server can be reached at all. */
const PROBE = '/healthz';
/** How long that may take before the connection counts as lost, in milliseconds. */
const PROBE_MS = 8000;

/** Whether the server answers. */
export async function isReached(ask: typeof fetch = fetch): Promise<boolean> {
  try {
    const answer = await ask(PROBE, { cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) });
    return answer.ok;
  } catch {
    return false;
  }
}
