/**
 * The parts of the form's script that touch no page (docs/slices/P1-19.md): what the device's draft leaves
 * out, how long it lasts, whether a birth date makes a minor, the shape of an address and of a number, the
 * digits of a code, how far the form has come. No library, so the browser loads little.
 */
import { countryOfPhone, toE164 } from '@platform/apply/phone';

import { CODE_DIGITS, type OneNotice } from '../one.ts';

// ---------------------------------------------------------------------------------------------------------
// The device's draft
// ---------------------------------------------------------------------------------------------------------

/** What the browser of the device keeps of a form that is being filled in. */
export interface Draft {
  /** When it was written, in milliseconds. */
  at: number;
  /** The answers by the name of their field. */
  fields: Record<string, string[]>;
}

/** How long a draft lasts: 14 days. */
export const DRAFT_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

/** What the names of the drafts start with in the browser's storage; the season's slug follows. */
export const DRAFT_PREFIX = 'apply:';

/**
 * The groups the device never keeps: the health answers, the church and how one serves there, and what is typed
 * of other people: the pastor, the guardian, the emergency contact, the children, and whom one would serve with.
 * A consent is left out too: it is given to a text, which may have changed by the next day.
 */
const NEVER_KEPT = [
  'medical',
  'church',
  'service',
  'pastor',
  'guardian',
  'emergency',
  'dependents',
  'serveWith',
  'consents',
];

/** What a post carries beside the answers. */
const NO_ANSWERS = ['token', 'website', 'texts', 'expected', 'action', 'code', 'challenge'];

/**
 * Whether the device's draft may hold the field `name`. `sealed` names the season's questions that are marked
 * sensitive, whose answers are left out as the health answers are.
 */
export function isKept(name: string, sealed: ReadonlySet<string> = new Set()): boolean {
  const group = name.split('.')[0] ?? '';
  return (
    name !== '' && !NEVER_KEPT.includes(group) && !NO_ANSWERS.includes(name) && !sealed.has(name)
  );
}

/** The draft of the form's `entries` at `now`: every answer that says something and may be kept. */
export function draftOf(
  entries: Iterable<readonly [string, unknown]>,
  sealed: ReadonlySet<string>,
  now: number,
): Draft {
  const fields = new Map<string, string[]>();
  for (const [name, value] of entries) {
    // A file is no text, and none is kept.
    if (typeof value !== 'string' || value === '' || !isKept(name, sealed)) continue;
    fields.set(name, [...(fields.get(name) ?? []), value]);
  }
  return { at: now, fields: Object.fromEntries(fields) };
}

/** The draft a text of the browser's storage holds, or `undefined` for one out of form or past its 14 days. */
export function readDraft(text: string | null, now: number): Draft | undefined {
  if (text === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const { at, fields } = parsed as { at?: unknown; fields?: unknown };
  if (typeof at !== 'number' || at > now || now - at > DRAFT_LIFE_MS) return undefined;
  if (typeof fields !== 'object' || fields === null) return undefined;
  const kept: Record<string, string[]> = {};
  for (const [name, values] of Object.entries(fields)) {
    if (!isKept(name) || !Array.isArray(values)) continue;
    kept[name] = values.filter((value): value is string => typeof value === 'string');
  }
  return { at, fields: kept };
}

/** Takes the draft of a season's form out of the browser's storage, when there is one. */
export function dropDraft(store: Pick<Storage, 'removeItem'> | undefined, season: string): void {
  store?.removeItem(`${DRAFT_PREFIX}${season}`);
}

// ---------------------------------------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------------------------------------

/**
 * The refusals said in the page as it stands. Whoever meets `suspended`, `held` or `failed` may have used a
 * right code already: a second post of it would answer that the code has ended, and the reason would be lost.
 */
export const SAID = ['fast', 'unreadable', 'challenge', 'suspended', 'held', 'failed'] as const;

/** Whether a refusal needs a page drawn anew: its token, its texts, its questions or its answers are others. */
export function isRedrawn(reason: OneNotice): boolean {
  return !(SAID as readonly OneNotice[]).includes(reason);
}

/** Whether nothing is left to do with the code after this refusal. */
export function endsCode(reason: OneNotice): boolean {
  return reason === 'suspended' || reason === 'held' || reason === 'failed';
}

/** Whether the team is the way on, whose address then stands beside the sentence. */
export function isWritten(reason: OneNotice): boolean {
  return reason === 'held' || reason === 'suspended';
}

// ---------------------------------------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------------------------------------

/** `YYYY-MM-DD` of the three fields, `undefined` while one is empty, `null` for a day that does not exist. */
export function dayOf(year: string, month: string, day: string): string | null | undefined {
  if (year.trim() === '' || month.trim() === '' || day.trim() === '') return undefined;
  if (!/^\d{4}$/.test(year.trim()) || !/^\d{1,2}$/.test(month.trim())) return null;
  if (!/^\d{1,2}$/.test(day.trim())) return null;
  const [y, m, d] = [Number(year), Number(month), Number(day)];
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return `${year.trim()}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Whether someone born on `birth` is not yet 18 on `first`, both `YYYY-MM-DD`: `isMinor` of `@platform/apply/age`. */
export function isUnderAge(birth: string, first: string): boolean {
  const eighteen = `${String(Number(birth.slice(0, 4)) + 18).padStart(4, '0')}${birth.slice(4)}`;
  // Days written YYYY-MM-DD compare as texts in the order of the calendar.
  return first < eighteen;
}

// ---------------------------------------------------------------------------------------------------------
// Addresses, numbers, codes
// ---------------------------------------------------------------------------------------------------------

/** Whether a text has the shape of an email address; the server decides whether it is one. */
export function looksLikeEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(text.trim());
}

/**
 * An address as the door writes it back: its first letter, three dots and its domain (docs/slices/P1-23.md, section
 * 2). Whoever typed it knows it by that; whoever looks over their shoulder does not learn it.
 */
export function maskedAddress(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return address;
  const first = String.fromCodePoint(address.codePointAt(0) ?? 0);
  return `${first}\u2022\u2022\u2022${address.slice(at)}`;
}

/** The country a number typed with its `+` belongs to; `picked` is kept when it shares the code. */
export function countryOfTyped(typed: string, picked: string): string | undefined {
  const number = toE164('', typed);
  return number === undefined ? undefined : countryOfPhone(number, picked);
}

/**
 * A number typed with its `+` as it reads beside the code `code` of the list, which already shows the first
 * digits. One whose national part begins with 0 is left as it was typed: in a few countries that 0 is part of
 * the number, and the server would take it for the prefix of a call inside the country.
 */
export function besideCode(typed: string, code: string): string {
  const [text, shown] = [typed.trim(), code.replace(/[^+0-9]/g, '')];
  if (shown === '+' || shown === '' || !text.startsWith(shown)) return typed;
  const rest = text.slice(shown.length).replace(/^[\s().\-/]+/, '');
  return rest === '' || rest.startsWith('0') ? typed : rest;
}

/** Whether a text is a number that can be dialled: with its `+`, or in the country `picked`. */
export function looksLikePhone(typed: string, picked: string): boolean {
  return toE164(picked, typed) !== undefined;
}

/** Whether one field that takes a phone or an email holds either; a number without a country is let through. */
export function looksLikeReach(text: string): boolean {
  if (text.includes('@')) return looksLikeEmail(text);
  return /^\+?[0-9 ().\-/]*$/.test(text.trim()) && text.replace(/\D/g, '').length >= 6;
}

/** The digits of what was typed or pasted into the code's field, six at the most. */
export function digitsOf(text: string): string {
  return text.replace(/\D/g, '').slice(0, CODE_DIGITS);
}
